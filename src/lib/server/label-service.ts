import "server-only";
import { contactFromEnv } from "@/lib/legal-content";
import { FedExClient, FedExError, fetchTransport } from "@/lib/shipping/fedex/client";
import { fedexConfigFromEnv, isConfigured } from "@/lib/shipping/fedex/config";
import { normalizePhone } from "@/lib/shipping/fedex/ship";
import { normalizeWeight } from "@/lib/shipping/fedex/weight";
import { serviceClient } from "./db";
import { notifyShipped } from "./email-service";
import { auditAdmin } from "./staff";

/** Off until COMPADRES_FEDEX_LABELS=true: FedEx must enable the Ship API and approve sample labels first. */
export function labelSetup(): { ok: true; client: FedExClient; shipperPhone: string } | { ok: false; reason: string } {
  const env = process.env;
  if (env.COMPADRES_FEDEX_LABELS?.trim().toLowerCase() !== "true") return { ok: false, reason: "Label printing is switched off. Set COMPADRES_FEDEX_LABELS=true in Vercel after FedEx approves your labels." };
  const cfg = fedexConfigFromEnv(env);
  if (env.COMPADRES_SHIPPING_PROVIDER !== "fedex" || !isConfigured(cfg)) return { ok: false, reason: "FedEx is not configured." };
  const shipperPhone = normalizePhone(env.COMPADRES_CONTACT_PHONE);
  if (!shipperPhone) return { ok: false, reason: "Set COMPADRES_CONTACT_PHONE (your 10 digit business phone) in Vercel. FedEx requires it on a label." };
  return { ok: true, client: new FedExClient(cfg, fetchTransport), shipperPhone };
}

export type LabelResult = { ok: true } | { ok: false; message: string };
const no = (message: string): LabelResult => ({ ok: false, message });

export async function createLabel(orderId: string, staffId: string, phoneInput: string): Promise<LabelResult> {
  const setup = labelSetup();
  if (!setup.ok) return no(setup.reason);
  const db = serviceClient();
  const { data: o } = await db.from("orders").select("id, number, status, shipping_service, shipping_address, order_items(product_id, quantity)").eq("id", orderId).maybeSingle();
  if (!o) return no("Order not found.");
  if (o.status !== "processing" && o.status !== "packed") return no("Only a paid order that has not shipped can get a label.");
  const a = o.shipping_address as Record<string, string> | null;
  if (!a || !o.shipping_service) return no("The order has no shipping address or service.");
  const phone = normalizePhone(phoneInput || a.phone);
  if (!phone) return no("Enter the customer's 10 digit phone number.");

  const items = o.order_items as { product_id: string | null; quantity: number }[];
  const { data: prods } = await db.from("products").select("id, weight_oz").in("id", items.map((i) => i.product_id).filter((x): x is string => !!x));
  let ounces = 0;
  for (const i of items) {
    const w = Number(prods?.find((p) => p.id === i.product_id)?.weight_oz ?? 0);
    if (!(w > 0)) return no("A product on this order has no weight. Add it under Products, then try again.");
    ounces += w * i.quantity;
  }

  // Claim the order before calling FedEx, so a double click cannot create two labels.
  const claim = await db.from("shipping_labels").insert({ order_id: orderId, service: o.shipping_service, created_by: staffId }).select("id").single();
  if (claim.error) return no(claim.error.code === "23505" ? "This order already has a label, or one is being made. Reload the page." : "Label storage is not set up. Run the shipping_labels database migration first.");

  const cfg = fedexConfigFromEnv(process.env);
  const business = contactFromEnv();
  try {
    const label = await setup.client.createShipment({
      service: o.shipping_service, weightLb: normalizeWeight(ounces, "oz").value,
      shipDate: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date()),
      shipper: { company: business.name, phone: setup.shipperPhone, street: business.address.split(",")[0].trim(), city: process.env.COMPADRES_FEDEX_ORIGIN_CITY?.trim() || "Kansas City", state: cfg.originState, postalCode: cfg.originPostalCode },
      recipient: { name: a.recipient, phone, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postalCode: a.postal_code },
    });
    const saved = await db.from("shipping_labels").update({ tracking_number: label.trackingNumber, label_pdf: label.pdfBase64 }).eq("id", claim.data.id);
    if (saved.error) { await setup.client.cancelShipment(label.trackingNumber).catch(() => undefined); throw new FedExError("The label could not be saved and was cancelled. Try again."); }
    const now = new Date().toISOString();
    await db.from("orders").update({ status: "packed", packed_at: now }).eq("id", orderId).eq("status", "processing");
    await db.from("orders").update({ tracking_number: label.trackingNumber, carrier_status_code: null, carrier_status_text: null }).eq("id", orderId);
    await auditAdmin(staffId, "order.label_created", "orders", orderId, { number: o.number });
    await notifyShipped(orderId, label.trackingNumber);
    return { ok: true };
  } catch (e) {
    await db.from("shipping_labels").delete().eq("id", claim.data.id).is("tracking_number", null);
    await auditAdmin(staffId, "order.label_failed", "orders", orderId, { number: o.number });
    return no(e instanceof FedExError ? e.message : "The label could not be made. Try again.");
  }
}

export async function cancelLabel(orderId: string, staffId: string): Promise<LabelResult> {
  const setup = labelSetup();
  if (!setup.ok) return no(setup.reason);
  const db = serviceClient();
  const { data: l } = await db.from("shipping_labels").select("id, tracking_number").eq("order_id", orderId).is("cancelled_at", null).maybeSingle();
  if (!l) return no("There is no label to cancel.");
  if (l.tracking_number) {
    try { await setup.client.cancelShipment(l.tracking_number); }
    catch (e) { return no(e instanceof FedExError ? e.message : "FedEx did not cancel the label."); }
  }
  await db.from("shipping_labels").update({ cancelled_at: new Date().toISOString() }).eq("id", l.id);
  await db.from("orders").update({ tracking_number: null, carrier_status_code: null, carrier_status_text: null }).eq("id", orderId);
  await auditAdmin(staffId, "order.label_cancelled", "orders", orderId, {});
  return { ok: true };
}
