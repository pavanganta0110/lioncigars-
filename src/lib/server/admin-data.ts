import "server-only";
import { serviceClient } from "./db";
import type { OpsOrder } from "@/lib/domain/operations";

export type OrderRow = OpsOrder & {
  email: string; total_cents: number; tax_cents: number; subtotal_cents: number; shipping_cents: number;
  state: string | null; item_count: number; refunded_cents: number;
};

const COLS = "id, number, status, created_at, paid_at, packed_at, tracking_number, carrier_status_code, carrier_status_checked_at, email, total_cents, tax_cents, subtotal_cents, shipping_cents, shipping_address, order_items(quantity), refunds(amount_cents, status)";

type Raw = Omit<OrderRow, "state" | "item_count" | "refunded_cents"> & { refunds: { amount_cents: number; status: string }[] | null; shipping_address: { state?: string } | null; order_items: { quantity: number }[] };
const shape = (r: Raw): OrderRow => ({ ...r, refunded_cents: (r.refunds ?? []).filter((f) => f.status === "completed").reduce((n, f) => n + f.amount_cents, 0), state: r.shipping_address?.state ?? null, item_count: (r.order_items ?? []).reduce((n, i) => n + i.quantity, 0) });

export async function loadOrders(opts: { sinceDays?: number; limit?: number } = {}): Promise<OrderRow[]> {
  let q = serviceClient().from("orders").select(COLS).order("created_at", { ascending: false }).limit(opts.limit ?? 500);
  if (opts.sinceDays) q = q.gte("created_at", new Date(Date.now() - opts.sinceDays * 86400_000).toISOString());
  const { data, error } = await q;
  if (error) throw error;
  return (data as unknown as Raw[]).map(shape);
}

import type { SalesLine } from "@/lib/domain/sales";
import { stockAlerts, type StockRow } from "@/lib/domain/inventory";

/** Line items of the last N days with their order's status/time, for the best-seller ranking. */
export async function loadSalesLines(sinceDays = 30): Promise<SalesLine[]> {
  const { data, error } = await serviceClient()
    .from("order_items").select("name, sku, quantity, unit_price_cents, orders!inner(status, created_at, paid_at)")
    .gte("orders.created_at", new Date(Date.now() - sinceDays * 86400_000).toISOString()).limit(5000);
  if (error) throw error;
  return (data as unknown as (Omit<SalesLine, "order"> & { orders: SalesLine["order"] })[]).map(({ orders, ...l }) => ({ ...l, order: orders }));
}

export async function loadStockRows(): Promise<StockRow[]> {
  const { data, error } = await serviceClient().from("products").select("id, name, sku, stock, low_stock_threshold, active").order("name");
  if (error) throw error;
  return data as StockRow[];
}

export async function loadStockAlerts() { return stockAlerts(await loadStockRows()); }

/** Completed refunds of the last N days, for the sales cards. */
export async function loadRefunds(sinceDays = 30): Promise<{ amount_cents: number; created_at: string }[]> {
  const { data, error } = await serviceClient().from("refunds").select("amount_cents, created_at").eq("status", "completed")
    .gte("created_at", new Date(Date.now() - sinceDays * 86400_000).toISOString()).limit(5000);
  if (error) throw error;
  return data ?? [];
}
