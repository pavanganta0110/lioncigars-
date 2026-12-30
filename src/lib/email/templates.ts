import { fedexTrackUrl } from "../domain/operations";
import { formatUsd } from "../domain/money";
import type { EmailKind } from "./types";

/** Pure templates: payload in, {subject, text, html} out. Everything interpolated into HTML is escaped. Never put card data here. */
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const safeUrl = (u: unknown) => (typeof u === "string" && /^https?:\/\/[^\s"'<>]+$/.test(u) ? u : null);

export type Address = { recipient?: string; line1?: string; line2?: string; city?: string; state?: string; postal_code?: string };
/** image and brandLogo are site paths ("/images/x.jpg") or full https URLs. */
export type OrderLine = { name: string; quantity: number; unit_price_cents: number; brand?: string; image?: string; brandLogo?: string };
export type OrderPayload = {
  orderId: string; number: number; name?: string; items: OrderLine[]; subtotal_cents: number; shipping_cents: number; tax_cents: number; total_cents: number;
  address: Address; siteUrl?: string;
  /** Where the customer writes for help or a refund. */
  help?: string; date?: string;
};
export type ShippedPayload = OrderPayload & { tracking: string; service?: string };
export type RefundPayload = { orderId: string; number: number; name?: string; amount_cents: number; fully: boolean; siteUrl?: string; items?: OrderLine[]; total_cents?: number; date?: string; help?: string;
  /** The business's own copy, not the customer's receipt. */
  staff?: boolean };
export type AdminOrderPayload = { orderId: string; number: number; total_cents: number; state?: string; items: OrderLine[]; siteUrl?: string };
export type LowStockPayload = { name: string; sku: string; stock: number; threshold: number; state: "low" | "out"; siteUrl?: string };
export type ReviewPayload = { what: string; number?: number; orderId?: string; siteUrl?: string };
export type TestPayload = { sentBy: string };

export type Rendered = { subject: string; text: string; html: string };
/** A picture URL an email client can load: https, or a path on our own site. */
const picture = (siteUrl: string | undefined, path: string | undefined) => (path ? (path.startsWith("/") ? at(siteUrl, path) : safeUrl(path)) : null);
const shell = (siteUrl: string | undefined, title: string, body: string) => {
  const seal = picture(siteUrl, "/images/lion-seal.png");
  return `<!doctype html><html><body style="margin:0;background:#f4f0e9;font-family:Arial,Helvetica,sans-serif;color:#1f1612"><div style="max-width:600px;margin:0 auto;padding:24px"><div style="background:#1f1612;color:#d6ad68;padding:18px 24px;font-size:20px;letter-spacing:.04em">${seal ? `<img src="${esc(seal)}" width="44" height="44" alt="" style="vertical-align:middle;margin-right:12px">` : ""}<span style="vertical-align:middle">Lion Cigars</span></div><div style="background:#ffffff;padding:24px;border:1px solid #e3dccf"><h1 style="font-size:20px;margin:0 0 16px">${esc(title)}</h1>${body}</div><p style="font-size:12px;color:#5f554b;margin:16px 0 0">Lion Cigars. For adults 21 and older.</p></div></body></html>`;
};
const CELL = "padding:10px 0;border-bottom:1px solid #eee;vertical-align:middle";
const linesHtml = (siteUrl: string | undefined, items: OrderLine[]) => `<table style="width:100%;border-collapse:collapse;font-size:14px">${items.map((i) => {
  const img = picture(siteUrl, i.image), logo = picture(siteUrl, i.brandLogo);
  const brand = i.brand ? `<div style="font-size:12px;color:#5f554b;margin-bottom:2px">${logo ? `<img src="${esc(logo)}" height="22" alt="" style="vertical-align:middle;margin-right:6px">` : ""}${esc(i.brand)}</div>` : "";
  return `<tr>${img ? `<td style="${CELL};width:76px"><img src="${esc(img)}" width="64" alt="" style="display:block;border-radius:4px"></td>` : ""}<td style="${CELL}"${img ? "" : ` colspan="2"`}>${brand}${esc(i.name)} &times; ${i.quantity}</td><td style="${CELL};text-align:right">${formatUsd(i.unit_price_cents * i.quantity)}</td></tr>`;
}).join("")}</table>`;
const linesText = (items: OrderLine[]) => items.map((i) => `  ${i.name} x ${i.quantity}: ${formatUsd(i.unit_price_cents * i.quantity)}`).join("\n");
const addrLines = (a: Address) => [a.recipient, [a.line1, a.line2].filter(Boolean).join(" "), [a.city, a.state].filter(Boolean).join(", ") + (a.postal_code ? ` ${a.postal_code}` : "")].filter((s) => s && s.trim());
const totalsHtml = (p: OrderPayload) => `<p style="font-size:14px;line-height:1.7;margin:12px 0">Subtotal ${formatUsd(p.subtotal_cents)}<br>Shipping (adult signature) ${formatUsd(p.shipping_cents)}<br>Estimated sales tax ${formatUsd(p.tax_cents)}<br><strong>Total ${formatUsd(p.total_cents)}</strong></p>`;
const totalsText = (p: OrderPayload) => `Subtotal: ${formatUsd(p.subtotal_cents)}\nShipping (adult signature): ${formatUsd(p.shipping_cents)}\nEstimated sales tax: ${formatUsd(p.tax_cents)}\nTotal: ${formatUsd(p.total_cents)}`;
const SIGNATURE = "An adult 21 or older must be present with a valid photo ID to sign for this delivery.";
const link = (url: string | null, label: string) => (url ? `<p><a href="${esc(url)}" style="color:#7a4f0c">${esc(label)}</a></p>` : "");
/** Order confirmation only: the window for changes, and the policies that apply to the purchase. */
const CHANGE_HOURS = 4;
const changeLine = (help: string, number: number) => `Need to change something, like the delivery address? Email ${help} with order #${number} within ${CHANGE_HOURS} hours of ordering.`;
const POLICIES = [["terms", "Terms of Sale"], ["privacy", "Privacy Policy"], ["returns", "Returns Policy"]] as const;
const policies = (siteUrl: string | undefined) => POLICIES.flatMap(([slug, label]) => { const url = at(siteUrl, `/legal/${slug}`); return url ? [{ url, label }] : []; });
const helpText = (help: string | undefined, number: number) => (help ? `\nQuestions or a refund request? Email ${help} with order #${number}.\n` : "");
const helpHtml = (help: string | undefined, number: number) => (help ? `<p style="font-size:14px">Questions or a refund request? Email <a href="mailto:${esc(help)}?subject=${encodeURIComponent(`Order #${number}`)}" style="color:#7a4f0c">${esc(help)}</a> with order #${number}.</p>` : "");
const at = (siteUrl: string | undefined, path: string) => safeUrl(siteUrl ? `${siteUrl.replace(/\/+$/, "")}${path}` : null);

const THANKS = "Thank you for shopping with us!";
const FOOTER = '<p style="font-size:12px;color:#5f554b;margin:16px 0 0">';

/** Every email to a customer ends with a thank you; staff emails do not. */
export function renderEmail(kind: EmailKind, payload: unknown): Rendered {
  const r = render(kind, payload);
  if (kind.startsWith("admin_") || (payload as { staff?: boolean }).staff) return r;
  return { ...r, text: `${r.text}\n${THANKS}\n`, html: r.html.replace(`</div>${FOOTER}`, `<p style="font-size:15px;margin:20px 0 0"><strong>${THANKS}</strong></p></div>${FOOTER}`) };
}

function render(kind: EmailKind, payload: unknown): Rendered {
  switch (kind) {
    case "order_confirmation": {
      const p = payload as OrderPayload;
      const url = at(p.siteUrl, `/order/${p.orderId}`);
      return {
        subject: `Your Lion Cigars order #${p.number} is confirmed`,
        text: `Thank you${p.name ? `, ${p.name}` : ""}! We received your payment for order #${p.number}${p.date ? ` on ${p.date}` : ""}.\n\nReceipt\n${linesText(p.items)}\n\n${totalsText(p)}\n\nShip to:\n${addrLines(p.address).map((l) => `  ${l}`).join("\n")}\n\n${SIGNATURE}\nWe will email you again with a FedEx tracking number when your order ships.${url ? `\n\nView your order: ${url}` : ""}\n${p.help ? `\n${changeLine(p.help, p.number)}\n` : ""}${helpText(p.help, p.number)}${policies(p.siteUrl).map((l) => `\n${l.label}: ${l.url}`).join("")}\n`,
        html: shell(p.siteUrl, `Thank you${p.name ? `, ${p.name}` : ""}! Order #${p.number} is confirmed`, `<p>We received your payment. This is your receipt${p.date ? `, dated ${esc(p.date)}` : ""}.</p>${linesHtml(p.siteUrl, p.items)}${totalsHtml(p)}<p style="font-size:14px"><strong>Ship to</strong><br>${addrLines(p.address).map(esc).join("<br>")}</p><p style="font-size:14px">${esc(SIGNATURE)}</p><p style="font-size:14px">We will email you again with a FedEx tracking number when your order ships.</p>${link(url, "View your order")}${p.help ? `<p style="font-size:14px"><strong>${esc(changeLine(p.help, p.number))}</strong></p>` : ""}${helpHtml(p.help, p.number)}<p style="font-size:12px;color:#5f554b">${policies(p.siteUrl).map((l) => `<a href="${esc(l.url)}" style="color:#7a4f0c">${esc(l.label)}</a>`).join(" &middot; ")}</p>`),
      };
    }
    case "order_shipped": {
      const p = payload as ShippedPayload;
      const track = fedexTrackUrl(p.tracking);
      return {
        subject: `Your Lion Cigars order #${p.number} has shipped`,
        text: `Good news${p.name ? `, ${p.name}` : ""}: order #${p.number} is on its way by FedEx${p.service ? ` (${p.service})` : ""}.\n\nTracking number: ${p.tracking}\nTrack it: ${track}\n\nShipping to:\n${addrLines(p.address).map((l) => `  ${l}`).join("\n")}\n\n${SIGNATURE}\n${helpText(p.help, p.number)}`,
        html: shell(p.siteUrl, `Order #${p.number} has shipped`, `<p>Your order is on its way by FedEx${p.service ? ` (${esc(p.service)})` : ""}.</p><p style="font-size:16px"><strong>Tracking number: ${esc(p.tracking)}</strong></p>${link(track, "Track your package")}<p style="font-size:14px"><strong>Shipping to</strong><br>${addrLines(p.address).map(esc).join("<br>")}</p><p style="font-size:14px">${esc(SIGNATURE)}</p>${linesHtml(p.siteUrl, p.items)}${helpHtml(p.help, p.number)}`),
      };
    }
    case "order_delivered": {
      const p = payload as ShippedPayload;
      const track = fedexTrackUrl(p.tracking);
      return {
        subject: `Your Lion Cigars order #${p.number} was delivered`,
        text: `${p.name ? `${p.name}, o` : "O"}rder #${p.number} was delivered, according to FedEx.\n\n${linesText(p.items)}\n\nTracking: ${track}\n\nIf something is wrong or missing, contact us within 7 days.\n${helpText(p.help, p.number)}`,
        html: shell(p.siteUrl, `Order #${p.number} was delivered`, `<p>FedEx reports that your order has been delivered.</p>${linesHtml(p.siteUrl, p.items)}<p style="font-size:14px">If something is wrong or missing, contact us within 7 days.</p>${link(track, "Delivery details")}${helpHtml(p.help, p.number)}`),
      };
    }
    case "refund_issued": {
      const p = payload as RefundPayload;
      const kind = p.fully ? "full" : "partial";
      if (p.staff) {
        const url = at(p.siteUrl, `/admin/orders/${p.orderId}`);
        const line = `A ${kind} refund of ${formatUsd(p.amount_cents)} was issued on order #${p.number}. The customer has been emailed a receipt.`;
        return { subject: `Refund issued on order #${p.number}: ${formatUsd(p.amount_cents)}`, text: `${line}${url ? `\n${url}` : ""}\n`, html: shell(p.siteUrl, `Refund on order #${p.number}`, `<p>${esc(line)}</p>${link(url, "Open the order")}`) };
      }
      const facts = [`Order: #${p.number}`, p.date ? `Refund date: ${p.date}` : "", p.total_cents === undefined ? "" : `Order total: ${formatUsd(p.total_cents)}`, `Refunded: ${formatUsd(p.amount_cents)}`].filter(Boolean);
      return {
        subject: `Refund receipt for order #${p.number}`,
        text: `We issued a ${kind} refund of ${formatUsd(p.amount_cents)} for order #${p.number}. It can take several business days to appear on your card statement.\n\nRefund receipt\n${facts.join("\n")}\n${p.items?.length ? `\n${linesText(p.items)}\n` : ""}${helpText(p.help, p.number)}`,
        html: shell(p.siteUrl, `Refund receipt for order #${p.number}`, `<p>We issued a ${kind} refund of <strong>${formatUsd(p.amount_cents)}</strong> to the card you paid with.</p><p style="font-size:14px;line-height:1.7">${facts.map(esc).join("<br>")}</p>${p.items?.length ? linesHtml(p.siteUrl, p.items) : ""}<p style="font-size:14px">It can take several business days to appear on your card statement.</p>${helpHtml(p.help, p.number)}`),
      };
    }
    case "admin_new_order": {
      const p = payload as AdminOrderPayload;
      const url = at(p.siteUrl, `/admin/orders/${p.orderId}`);
      return {
        subject: `New paid order #${p.number}: ${formatUsd(p.total_cents)}${p.state ? ` (${p.state})` : ""}`,
        text: `Order #${p.number} was paid: ${formatUsd(p.total_cents)}${p.state ? `, ship to ${p.state}` : ""}.\n\n${linesText(p.items)}\n\nPack it, then record the FedEx tracking number on the order.${url ? `\n${url}` : ""}\n`,
        html: shell(p.siteUrl, `New paid order #${p.number}`, `<p><strong>${formatUsd(p.total_cents)}</strong>${p.state ? ` to ${esc(p.state)}` : ""}</p>${linesHtml(p.siteUrl, p.items)}<p style="font-size:14px">Pack it, then record the FedEx tracking number on the order.</p>${link(url, "Open the order")}`),
      };
    }
    case "admin_low_stock": {
      const p = payload as LowStockPayload;
      const url = at(p.siteUrl, "/admin/products?filter=low");
      const out = p.state === "out";
      return {
        subject: `${out ? "OUT OF STOCK" : "Low stock"}: ${p.name}`,
        text: `${p.name} (${p.sku}) is ${out ? "out of stock" : `low: ${p.stock} left (alert level ${p.threshold})`}.${url ? `\nRestock: ${url}` : ""}\n`,
        html: shell(p.siteUrl, `${out ? "Out of stock" : "Low stock"}: ${p.name}`, `<p>${esc(p.name)} (${esc(p.sku)}) is ${out ? "<strong>out of stock</strong>" : `low: <strong>${p.stock}</strong> left (alert level ${p.threshold})`}.</p>${link(url, "Open products needing restock")}`),
      };
    }
    case "admin_needs_review": {
      const p = payload as ReviewPayload;
      const url = at(p.siteUrl, p.orderId ? `/admin/orders/${p.orderId}` : "/admin/payments");
      return {
        subject: `Needs review: ${p.what}${p.number ? ` (order #${p.number})` : ""}`,
        text: `${p.what}${p.number ? ` on order #${p.number}` : ""} needs a person to check the payment processor. Nothing further will happen automatically.${url ? `\n${url}` : ""}\n`,
        html: shell(p.siteUrl, "Needs review", `<p>${esc(p.what)}${p.number ? ` on order #${p.number}` : ""} needs a person to check the payment processor. Nothing further will happen automatically.</p>${link(url, "Open in the admin")}`),
      };
    }
    case "admin_test": {
      const p = payload as TestPayload;
      return { subject: "Lion Cigars test email", text: `This is a test email requested by ${p.sentBy}. If you can read it, email is working.\n`, html: shell(undefined, "Test email", `<p>This is a test email requested by ${esc(p.sentBy)}. If you can read it, email is working.</p>`) };
    }
  }
}
