import { describe, expect, it } from "vitest";
import { freshDb } from "./harness";

describe("shipping_labels", () => {
  it("allows one active label per order and hides labels from the public", async () => {
    const db = await freshDb();
    const { rows } = await db.query<{ id: string }>("insert into orders(email, total_cents, subtotal_cents) values ('a@b.test', 100, 100) returning id");
    const add = () => db.query("insert into shipping_labels(order_id, service) values ($1, 'ground_home_delivery')", [rows[0].id]);
    await add();
    await expect(add()).rejects.toThrow(/shipping_labels_one_active/);
    await db.query("update shipping_labels set cancelled_at = now()");
    await add();
    await db.exec("set role anon");
    await expect(db.query("select * from shipping_labels")).rejects.toThrow(/permission denied/);
  }, 60_000);
});
