/**
 * orders.idempotency_key is unique, and the checkout fingerprint repeats when the same browser submits the same cart
 * again (for example after a declined card). Decide what that resubmission should do instead of failing on the key.
 */
export type ExistingOrder = {
  id: string; status: string; email: string; total_cents: number; created_at: string;
  shipping_address: Record<string, string | undefined> | null;
};
export type Wanted = { email: string; totalCents: number; address: Record<string, string> };
export type KeyDecision = { kind: "create"; key: string } | { kind: "reuse"; orderId: string } | { kind: "duplicate" };

const DOUBLE_SUBMIT_MS = 60_000;
/** Older unpaid orders are not reused: their age confirmation is close to expiring. */
const REUSE_MS = 12 * 3600_000;
const ADDRESS_FIELDS = ["recipient", "phone", "line1", "line2", "city", "state", "postal_code"];

const same = (o: ExistingOrder, w: Wanted) =>
  o.email.toLowerCase() === w.email.toLowerCase() && o.total_cents === w.totalCents &&
  ADDRESS_FIELDS.every((f) => (o.shipping_address?.[f] ?? "") === (w.address[f] ?? ""));

export async function decideOrderKey(base: string, find: (key: string) => Promise<ExistingOrder | null>, wanted: Wanted, now: number): Promise<KeyDecision> {
  let key = base;
  for (let i = 0; i < 20; i++) {
    const o = await find(key);
    if (!o) return { kind: "create", key };
    const age = now - new Date(o.created_at).getTime();
    if (o.status === "pending" && age < REUSE_MS && same(o, wanted)) return { kind: "reuse", orderId: o.id };
    // A second click that arrives just after the first one was paid must not buy the cart twice.
    if (o.status !== "pending" && o.status !== "cancelled" && age < DOUBLE_SUBMIT_MS) return { kind: "duplicate" };
    key = `${base}:${o.id}`;
  }
  return { kind: "duplicate" };
}
