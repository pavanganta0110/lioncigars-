import { createHmac, timingSafeEqual } from "node:crypto";
import { nmiApiBase, type NmiConfig } from "./config";
import { decodeNmiToken } from "./token";
import type { Transport } from "../quickbooks/transport";
import type {
  AuthorizeRequest, BillingContact, AuthorizeResult, CaptureRequest, CaptureResult, PaymentEvent, PaymentFailure, PaymentProvider,
  RefundRequest, RefundResult, VoidRequest, VoidResult, WebhookVerification,
} from "../types";

export const NMI_SIGNATURE_HEADER = "webhook-signature";
const dollars = (cents: number) => (cents / 100).toFixed(2);
const toCents = (v: unknown) => (typeof v === "string" || typeof v === "number") && v !== "" && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) : NaN;

const FAIL = {
  declined: { code: "declined", message: "The card was declined." },
  invalid_token: { code: "invalid_token", message: "The card details could not be used." },
  provider_error: { code: "provider_error", message: "The payment processor could not complete the request." },
  unavailable: { code: "unavailable", message: "Payments are not connected." },
} as const;
const failure = (k: keyof typeof FAIL, providerCode?: string): PaymentFailure => ({ ok: false, ...FAIL[k], ...(providerCode ? { providerCode } : {}) });
const safeCode = (v: string | null) => (v && /^[\w.-]{1,40}$/.test(v) ? v : undefined);

/** Plain words only: anything long with a digit in it (card, key, token, reference) is masked. */
const scrub = (text: string | null) => (text ?? "")
  .replace(/[^\w .,:;()'\/-]/g, " ")
  .replace(/(?=[\w-]*\d)[\w-]{6,}|\w{20,}/g, "***")
  .replace(/\s+/g, " ").trim().slice(0, 160);

/** NMI's field names; empty values are left out. */
function billingFields(b: BillingContact = {}): Record<string, string> {
  const [first = "", ...rest] = (b.name ?? "").trim().split(/\s+/);
  const all = {
    first_name: first, last_name: rest.join(" ") || first, email: b.email, phone: b.phone,
    address1: b.line1, address2: b.line2, city: b.city, state: b.state, country: b.country,
  };
  return Object.fromEntries(Object.entries(all).flatMap(([k, v]) => (v?.trim() ? [[k, v.trim().slice(0, 100)]] : [])));
}

type Outcome = { ok: true; reference: string } | { ok: false; failure: PaymentFailure };

/**
 * NMI Payment API (form-encoded request, query-string response) with Collect.js tokens. Processor error text is never
 * copied into customer messages; a scrubbed copy goes to the staff audit log.
 * NOTE: shapes follow NMI's public documentation and are covered by fake-transport tests; they have NOT been
 * exercised against NMI's sandbox from this codebase yet.
 */
export class NmiProvider implements PaymentProvider {
  readonly name = "nmi" as const;
  constructor(readonly mode: "sandbox" | "live", private cfg: NmiConfig, private http: Transport) {}

  private async post(path: "transact.php" | "query.php", fields: Record<string, string>): Promise<string | null> {
    try {
      const res = await this.http({
        method: "POST", url: `${nmiApiBase(this.mode, this.cfg)}/${path}`,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ security_key: this.cfg.securityKey, ...fields }).toString(),
      });
      return res.status >= 200 && res.status < 300 ? res.text : null;
    } catch { return null; }
  }

  private async transact(fields: Record<string, string>): Promise<Outcome> {
    const text = await this.post("transact.php", fields);
    if (text === null) return { ok: false, failure: { ...failure("provider_error"), staffReason: "No answer from NMI" } };
    const r = new URLSearchParams(text.trim());
    const response = r.get("response");
    const id = r.get("transactionid") ?? "";
    if (response === "1" && /^\d+$/.test(id) && id !== "0") return { ok: true, reference: id };
    const code = safeCode(r.get("response_code"));
    const reason = scrub(r.get("responsetext"));
    const why = (f: PaymentFailure) => ({ ok: false as const, failure: reason ? { ...f, staffReason: reason } : f });
    if (response === "2") return why(failure("declined", code));
    // An expired or already-used payment token comes back as an error that names the token.
    if (/payment[ _]?token/i.test(r.get("responsetext") ?? "")) return why(failure("invalid_token", code));
    return why(failure("provider_error", code));
  }

  async authorize(r: AuthorizeRequest): Promise<AuthorizeResult> {
    const token = decodeNmiToken(r.token);
    if (!token) return failure("invalid_token");
    const o = await this.transact({
      type: "auth", amount: dollars(r.amountCents), payment_token: token, orderid: r.idempotencyKey,
      ...(r.description ? { order_description: r.description.slice(0, 255) } : {}),
      ...(r.postalCode ? { zip: r.postalCode } : {}),
      ...billingFields(r.billing),
      // Our own one-payment-per-order guard prevents double charges, so NMI's duplicate window is off.
      dup_seconds: "0",
    });
    return o.ok ? { ok: true, reference: o.reference, amountCents: r.amountCents } : o.failure;
  }

  async capture(r: CaptureRequest): Promise<CaptureResult> {
    const o = await this.transact({ type: "capture", transactionid: r.reference, amount: dollars(r.amountCents) });
    return o.ok ? { ok: true, reference: o.reference } : o.failure;
  }

  async void(r: VoidRequest): Promise<VoidResult> {
    const o = await this.transact({ type: "void", transactionid: r.reference });
    return o.ok ? { ok: true } : o.failure;
  }

  /**
   * NMI refunds settled charges only. An unsettled charge refunded in full is voided instead; a partial refund of an
   * unsettled charge is refused until it settles (usually the next day).
   */
  async refund(r: RefundRequest): Promise<RefundResult> {
    if (r.amountCents <= 0) return failure("provider_error", "invalid_amount");   // NMI reads 0.00 as "refund everything"
    const xml = await this.post("query.php", { transaction_id: r.reference });
    const condition = xml?.match(/<condition>\s*([a-z_]+)\s*<\/condition>/i)?.[1];
    if (!xml || !condition) return failure("provider_error", "not_refundable");
    if (condition === "pendingsettlement") {
      const captured = [...xml.matchAll(/<action>([\s\S]*?)<\/action>/g)]
        .map((m) => m[1]).filter((a) => /<action_type>\s*(capture|sale)\s*<\/action_type>/.test(a) && /<success>\s*1\s*<\/success>/.test(a))
        .map((a) => toCents(a.match(/<amount>\s*([\d.]+)\s*<\/amount>/)?.[1])).pop();
      if (captured !== r.amountCents) return failure("provider_error", "unsettled_partial_refund");
      const v = await this.transact({ type: "void", transactionid: r.reference });
      return v.ok ? { ok: true, reference: v.reference } : v.failure;
    }
    if (condition !== "complete") return failure("provider_error", "not_refundable");
    const o = await this.transact({ type: "refund", transactionid: r.reference, amount: dollars(r.amountCents) });
    return o.ok ? { ok: true, reference: o.reference } : o.failure;
  }

  /** NMI signs `nonce.rawBody`: `Webhook-Signature: t=<nonce>,s=<hex HMAC-SHA256 with the signing key>`. */
  async verifyWebhook(raw: string, headers: { get(name: string): string | null }): Promise<WebhookVerification> {
    const key = this.cfg.signingKey;
    if (key.length < 8) return { ok: false, reason: "not_configured" };
    const m = (headers.get(NMI_SIGNATURE_HEADER) ?? "").trim().match(/^t=([^,]{1,200}),\s*s=([0-9a-fA-F]{64})$/);
    if (!m) return { ok: false, reason: "bad_signature" };
    const want = createHmac("sha256", key).update(`${m[1]}.${raw}`, "utf8").digest("hex");
    if (!timingSafeEqual(Buffer.from(want), Buffer.from(m[2].toLowerCase()))) return { ok: false, reason: "bad_signature" };
    try {
      const j = JSON.parse(raw) as { event_id?: unknown; event_type?: unknown; event_body?: { transaction_id?: unknown; action?: { amount?: unknown } } };
      if (typeof j.event_id !== "string" || !j.event_id || j.event_id.length > 200) return { ok: false, reason: "bad_payload" };
      const et = String(j.event_type ?? "");
      const type: PaymentEvent["type"] = /^transaction\.(sale|capture)\.success$/.test(et) ? "charge.captured"
        : /^transaction\.(sale|auth)\.failure$/.test(et) ? "charge.declined"
        : et === "transaction.void.success" ? "charge.voided" : et === "transaction.refund.success" ? "charge.refunded" : "unknown";
      const id = j.event_body?.transaction_id === undefined ? undefined : String(j.event_body.transaction_id).slice(0, 100);
      const amount = toCents(j.event_body?.action?.amount);
      // For a refund event the id is the refund's own transaction id; NMI does not document a link to the original charge.
      const ev: PaymentEvent = { id: j.event_id, type, ...(type === "charge.refunded" ? { refundRef: id } : { chargeRef: id }), ...(Number.isInteger(amount) ? { amountCents: Math.abs(amount) } : {}) };
      return { ok: true, events: [ev] };
    } catch { return { ok: false, reason: "bad_payload" }; }
  }
}

export const signNmiWebhook = (key: string, nonce: string, body: string) => `t=${nonce},s=${createHmac("sha256", key).update(`${nonce}.${body}`, "utf8").digest("hex")}`;
