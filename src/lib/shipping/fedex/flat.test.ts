import { describe, expect, it } from "vitest";
import { flatRate } from "./provider";

const r = (service: string, cents: number) => ({ service, cents });

describe("flat shipping", () => {
  it("offers Home Delivery only, at $20", () => {
    expect(flatRate([r("first_overnight", 12283), r("fedex_express_saver", 3859), r("ground_home_delivery", 3259)])).toEqual([r("ground_home_delivery", 2000)]);
  });
  it("falls back to the cheapest service, and offers nothing when FedEx has nothing", () => {
    expect(flatRate([r("first_overnight", 12283), r("fedex_2_day", 3887)])).toEqual([r("fedex_2_day", 2000)]);
    expect(flatRate([])).toEqual([]);
  });
});
