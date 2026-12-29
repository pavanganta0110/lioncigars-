import { FedExClient, fetchTransport } from "./client";
import type { FedExConfig } from "./config";
import { normalizeWeight } from "./weight";

/** What every customer pays for shipping, whatever FedEx charges the business. Owner's decision. */
export const FLAT_SHIPPING_CENTS = 2000;

/** One option at the flat price: Home Delivery, or the cheapest service FedEx offers where Home Delivery is not available. */
export function flatRate<T extends { service: string; cents: number }>(rates: T[]): T[] {
  const pick = rates.find((r) => r.service === "ground_home_delivery") ?? [...rates].sort((a, b) => a.cents - b.cents)[0];
  return pick ? [{ ...pick, cents: FLAT_SHIPPING_CENTS }] : [];
}

type Rate = { service: string; label: string; cents: number; adultSignature: boolean };

/** ShippingProvider backed by FedEx. Any failure returns no rates: checkout then fails closed. */
export class FedExShippingProvider {
  readonly name = "fedex";
  private client: FedExClient;
  constructor(cfg: FedExConfig, transport = fetchTransport) { this.client = new FedExClient(cfg, transport); }
  async rates(ctx: { state: string; postalCode: string; weightOz: number }): Promise<Rate[]> {
    const w = normalizeWeight(ctx.weightOz, "oz");
    if (w.value <= 0) return [];
    try {
      const rates = await this.client.rates({ country: "US", state: ctx.state, postalCode: ctx.postalCode, weight: w.value, weightUnit: w.unit });
      return flatRate(rates.filter((r) => r.currency === "USD" && r.adultSignature)).map((r) => ({ service: r.service, label: r.label, cents: r.cents, adultSignature: r.adultSignature }));
    } catch { return []; }
  }
}
