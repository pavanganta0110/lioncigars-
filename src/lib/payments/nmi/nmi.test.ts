import { describe, expect, it } from "vitest";
import { selectPayment } from "../gate";
import { isAcceptableToken } from "../token";
import type { HttpRequest } from "../quickbooks/transport";
import { nmiApiBase, nmiCollectJsUrl, nmiConfigFromEnv, nmiConfigured } from "./config";
import { NmiProvider, signNmiWebhook } from "./provider";
import { decodeNmiToken, encodeNmiToken } from "./token";

const cfg = { securityKey: "test-security-key-0001", tokenizationKey: "tok-key-0001", signingKey: "signing-key-0001", liveHost: "" };
const TOKEN = encodeNmiToken("00000000-000000-000000-000000000000");
const approved = (id: string) => `response=1&responsetext=SUCCESS&transactionid=${id}&response_code=100`;
const query = (condition: string, amount = "25.00") =>
  `<nm_response><transaction><condition>${condition}</condition><action><amount>${amount}</amount><action_type>auth</action_type><success>1</success></action><action><amount>${amount}</amount><action_type>capture</action_type><success>1</success></action></transaction></nm_response>`;

function fake(...responses: (string | Error)[]) {
  const calls: { url: string; body: URLSearchParams }[] = [];
  const http = async (r: HttpRequest) => {
    calls.push({ url: r.url, body: new URLSearchParams(r.body) });
    const next = responses.shift() ?? "";
    if (next instanceof Error) throw next;
    return { status: 200, text: next };
  };
  return { http, calls };
}
const provider = (f: ReturnType<typeof fake>, mode: "sandbox" | "live" = "sandbox") => new NmiProvider(mode, cfg, f.http);

describe("nmi gate and config", () => {
  const base = { appEnv: "local", provider: "nmi", approved: undefined, quickbooksConfigured: false };
  it("not configured is UNAVAILABLE, never mocked", () => {
    for (const appEnv of ["local", "staging", "production"]) expect(selectPayment({ ...base, appEnv, nmiConfigured: false })).toMatchObject({ kind: "unavailable" });
  });
  it("live ONLY when production AND approved=true", () => {
    expect(selectPayment({ ...base, appEnv: "production", approved: "true", nmiConfigured: true })).toEqual({ kind: "nmi", mode: "live" });
    for (const [appEnv, ok] of [["production", "false"], ["staging", "true"]]) expect(selectPayment({ ...base, appEnv, approved: ok, nmiConfigured: true })).toEqual({ kind: "nmi", mode: "sandbox" });
  });
  it("needs all three keys and a bare hostname", () => {
    expect(nmiConfigured(cfg)).toBe(true);
    for (const k of ["securityKey", "tokenizationKey", "signingKey"] as const) expect(nmiConfigured({ ...cfg, [k]: "" })).toBe(false);
    expect(nmiConfigured({ ...cfg, liveHost: "https://evil.example/x" })).toBe(false);
    expect(nmiConfigured(nmiConfigFromEnv({}))).toBe(false);
  });
  it("sandbox mode never reaches a live host, even with a reseller host set", () => {
    const c = { ...cfg, liveHost: "secure.reseller.example" };
    expect(nmiApiBase("sandbox", c)).toBe("https://sandbox.nmi.com/api");
    expect(nmiCollectJsUrl("sandbox", c)).toBe("https://sandbox.nmi.com/token/Collect.js");
    expect(nmiApiBase("live", cfg)).toBe("https://secure.networkmerchants.com/api");
    expect(nmiApiBase("live", c)).toBe("https://secure.reseller.example/api");
  });
});

describe("nmi payments", () => {
  it("token passes the shared check and others are refused", async () => {
    expect(isAcceptableToken(TOKEN)).toBe(true);
    expect(decodeNmiToken("mock_tok_approve_abc12345")).toBeNull();
    const f = fake();
    expect(await provider(f).authorize({ amountCents: 100, token: "mock_tok_approve_abc12345", idempotencyKey: "p1" })).toMatchObject({ code: "invalid_token" });
    expect(f.calls).toHaveLength(0);
  });
  it("authorizes, captures and voids with the documented fields", async () => {
    const f = fake(approved("111"), approved("111"), approved("111"));
    const p = provider(f);
    expect(await p.authorize({ amountCents: 2500, token: TOKEN, idempotencyKey: "pay-1", postalCode: "64111" })).toEqual({ ok: true, reference: "111", amountCents: 2500 });
    expect(Object.fromEntries(f.calls[0].body)).toMatchObject({ type: "auth", amount: "25.00", orderid: "pay-1", zip: "64111", payment_token: "00000000-000000-000000-000000000000", dup_seconds: "0" });
    expect(await p.capture({ reference: "111", amountCents: 2500, idempotencyKey: "c" })).toEqual({ ok: true, reference: "111" });
    expect(await p.void({ reference: "111", amountCents: 2500, idempotencyKey: "v" })).toEqual({ ok: true });
    expect(f.calls.map((c) => c.body.get("type"))).toEqual(["auth", "capture", "void"]);
  });
  it("maps declines, spent tokens, errors and network failures without leaking processor text", async () => {
    const cases: [string | Error, string][] = [
      ["response=2&responsetext=DECLINE&response_code=200", "declined"],
      ["response=3&responsetext=Payment+Token+does+not+exist&response_code=300", "invalid_token"],
      ["response=3&responsetext=Authentication+Failed&response_code=300", "provider_error"],
      ["response=1&transactionid=0", "provider_error"],
      [new Error("timeout"), "provider_error"],
    ];
    for (const [res, code] of cases) {
      const r = await provider(fake(res)).authorize({ amountCents: 100, token: TOKEN, idempotencyKey: "p" });
      expect(r).toMatchObject({ ok: false, code });
      expect(r.ok ? "" : r.message).not.toMatch(/Authentication|DECLINE|does not exist/);
    }
  });
  it("sends the buyer's phone and address with the charge", async () => {
    const http = fake(approved("555"));
    await provider(http).authorize({ amountCents: 100, token: TOKEN, idempotencyKey: "p", billing: { name: "Jane Q Doe", email: "j@example.com", phone: "8165550100", line1: "1 Main St", line2: "", city: "Kansas City", state: "MO", country: "US" } });
    const b = http.calls[0].body;
    expect(Object.fromEntries(["first_name", "last_name", "phone", "email", "address1", "city", "state", "country"].map((k) => [k, b.get(k)])))
      .toEqual({ first_name: "Jane", last_name: "Q Doe", phone: "8165550100", email: "j@example.com", address1: "1 Main St", city: "Kansas City", state: "MO", country: "US" });
    expect(b.has("address2")).toBe(false);
  });
  it("keeps a scrubbed processor reason for staff", async () => {
    const text = encodeURIComponent("Authentication Failed REFID:123456789 key Q1w2E3r4T5y6U7i8 card 4111111111111111");
    const r = await provider(fake(`response=3&responsetext=${text}&response_code=300`)).authorize({ amountCents: 100, token: TOKEN, idempotencyKey: "p" });
    expect(r).toMatchObject({ ok: false, providerCode: "300" });
    const reason = r.ok ? "" : (r.staffReason ?? "");
    expect(reason).toContain("Authentication Failed");
    expect(reason).not.toMatch(/123456789|Q1w2E3r4|4111/);
  });
  const refund = { reference: "111", amountCents: 2500, idempotencyKey: "r" };
  it("refunds a settled charge", async () => {
    const f = fake(query("complete"), approved("222"));
    expect(await provider(f).refund({ ...refund, amountCents: 500 })).toEqual({ ok: true, reference: "222" });
    expect(Object.fromEntries(f.calls[1].body)).toMatchObject({ type: "refund", amount: "5.00", transactionid: "111" });
  });
  it("voids an unsettled full refund and refuses an unsettled partial one", async () => {
    const full = fake(query("pendingsettlement"), approved("111"));
    expect(await provider(full).refund(refund)).toEqual({ ok: true, reference: "111" });
    expect(full.calls[1].body.get("type")).toBe("void");
    const part = fake(query("pendingsettlement"));
    expect(await provider(part).refund({ ...refund, amountCents: 500 })).toMatchObject({ providerCode: "unsettled_partial_refund" });
    expect(part.calls).toHaveLength(1);
  });
  it("does not refund when the lookup fails or the charge is not refundable", async () => {
    for (const res of ["<nm_response></nm_response>", query("canceled"), new Error("x")]) {
      const f = fake(res);
      expect(await provider(f).refund(refund)).toMatchObject({ ok: false, providerCode: "not_refundable" });
      expect(f.calls).toHaveLength(1);
    }
  });
});

describe("nmi webhooks", () => {
  const body = JSON.stringify({ event_id: "evt-1", event_type: "transaction.refund.success", event_body: { transaction_id: "333", action: { amount: "-5.00" } } });
  const verify = (sig: string, raw = body) => new NmiProvider("sandbox", cfg, fake().http).verifyWebhook(raw, { get: (n) => (n === "webhook-signature" ? sig : null) });
  it("accepts a correctly signed event", async () => {
    expect(await verify(signNmiWebhook(cfg.signingKey, "n1", body))).toEqual({ ok: true, events: [{ id: "evt-1", type: "charge.refunded", refundRef: "333", amountCents: 500 }] });
  });
  it("rejects a missing, wrong-key or tampered signature", async () => {
    for (const sig of ["", "t=n1,s=00", signNmiWebhook("another-key-0001", "n1", body)]) expect(await verify(sig)).toEqual({ ok: false, reason: "bad_signature" });
    expect(await verify(signNmiWebhook(cfg.signingKey, "n1", body), body.replace("-5.00", "-500.00"))).toEqual({ ok: false, reason: "bad_signature" });
  });
});
