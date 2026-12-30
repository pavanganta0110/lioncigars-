import { describe, expect, it } from "vitest";
import { decideOrderKey, type ExistingOrder, type Wanted } from "./order-key";

const now = Date.parse("2026-12-30T12:00:00Z");
const address = { recipient: "Pat Lee", phone: "8165550100", line1: "1 Main St", line2: "", city: "Kansas City", state: "MO", postal_code: "64131" };
const wanted: Wanted = { email: "pat@example.com", totalCents: 3626, address };
const order = (o: Partial<ExistingOrder> = {}): ExistingOrder => ({ id: "o1", status: "pending", email: "pat@example.com", total_cents: 3626, created_at: new Date(now - 5 * 60_000).toISOString(), shipping_address: address, ...o });
const run = (rows: Record<string, ExistingOrder>, w = wanted) => decideOrderKey("k", async (key) => rows[key] ?? null, w, now);

describe("resubmitting the same cart", () => {
  it("first time: creates with the fingerprint", async () => expect(await run({})).toEqual({ kind: "create", key: "k" }));
  it("after a failed payment: pays the same unpaid order", async () => expect(await run({ k: order() })).toEqual({ kind: "reuse", orderId: "o1" }));
  it("changed details: a new order under a new key", async () => {
    expect(await run({ k: order() }, { ...wanted, address: { ...address, line1: "2 Oak St" } })).toEqual({ kind: "create", key: "k:o1" });
    expect(await run({ k: order({ total_cents: 1 }) })).toEqual({ kind: "create", key: "k:o1" });
  });
  it("buying the same cart again later: a new order; an immediate repeat of a paid one is refused", async () => {
    expect(await run({ k: order({ status: "processing" }) })).toEqual({ kind: "create", key: "k:o1" });
    expect(await run({ k: order({ status: "processing", created_at: new Date(now - 5000).toISOString() }) })).toEqual({ kind: "duplicate" });
  });
  it("follows the chain to the latest unpaid order", async () => {
    expect(await run({ k: order({ status: "refunded" }), "k:o1": order({ id: "o2" }) })).toEqual({ kind: "reuse", orderId: "o2" });
  });
});
