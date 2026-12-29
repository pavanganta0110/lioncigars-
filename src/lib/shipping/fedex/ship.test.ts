import { describe, expect, it } from "vitest";
import { FedExClient, FedExError, type Transport } from "./client";
import { fedexConfigFromEnv } from "./config";
import { errorCode, normalizePhone, parseShipResponse, shipBody, type LabelRequest } from "./ship";

const cfg = fedexConfigFromEnv({
  APP_ENV: "local", COMPADRES_FEDEX_API_BASE_URL: "https://apis-sandbox.fedex.com", COMPADRES_FEDEX_CLIENT_ID: "id", COMPADRES_FEDEX_CLIENT_SECRET: "secret",
  COMPADRES_FEDEX_ACCOUNT_NUMBER: "123456789", COMPADRES_FEDEX_ORIGIN_COUNTRY: "US", COMPADRES_FEDEX_ORIGIN_STATE: "MO", COMPADRES_FEDEX_ORIGIN_POSTAL_CODE: "64131",
});
const req: LabelRequest = {
  service: "ground_home_delivery", weightLb: 3, shipDate: "2026-12-29",
  shipper: { company: "Lion Cigars", phone: "8165550100", street: "1111 E 73rd St", city: "Kansas City", state: "MO", postalCode: "64131" },
  recipient: { name: "Test Recipient", phone: "8165550101", line1: "100 Test St", line2: "", city: "Kansas City", state: "MO", postalCode: "64111" },
};
const good = { output: { transactionShipments: [{ masterTrackingNumber: "794931654404", pieceResponses: [{ packageDocuments: [{ encodedLabel: "JVBERi0xLjQ=" }] }] }] } };

describe("fedex label", () => {
  it("always requires an adult signature and sends the paid service", () => {
    const s = shipBody("123456789", req).requestedShipment;
    expect(s.serviceType).toBe("GROUND_HOME_DELIVERY");
    expect(s.requestedPackageLineItems[0].packageSpecialServices.signatureOptionType).toBe("ADULT");
    expect(s.recipients[0].address.streetLines).toEqual(["100 Test St"]);
  });
  it("cleans phone numbers", () => {
    expect(normalizePhone("+1 (816) 555-0101")).toBe("8165550101");
    for (const bad of ["", "555-0101", undefined]) expect(normalizePhone(bad)).toBeNull();
  });
  it("accepts only a tracking number with a PDF", () => {
    expect(parseShipResponse(good)).toEqual({ trackingNumber: "794931654404", pdfBase64: "JVBERi0xLjQ=" });
    expect(parseShipResponse({ output: { transactionShipments: [{ masterTrackingNumber: "794931654404" }] } })).toBeNull();
  });
  it("creates and cancels, and reports only FedEx's error code", async () => {
    const calls: string[] = [];
    let shipStatus = 200;
    const transport: Transport = async (url, init) => {
      calls.push(`${init.method} ${url.replace(cfg.apiBaseUrl, "")}`);
      if (url.endsWith("/oauth/token")) return { status: 200, text: JSON.stringify({ access_token: "t" }) };
      if (init.method === "PUT") return { status: 200, text: JSON.stringify({ output: { cancelledShipment: true } }) };
      return { status: shipStatus, text: JSON.stringify(shipStatus === 200 ? good : { errors: [{ code: "PHONENUMBER.EMPTY", message: "private detail" }] }) };
    };
    const client = new FedExClient(cfg, transport);
    expect((await client.createShipment(req)).trackingNumber).toBe("794931654404");
    await client.cancelShipment("794931654404");
    expect(calls).toEqual(["POST /oauth/token", "POST /ship/v1/shipments", "PUT /ship/v1/shipments/cancel"]);
    shipStatus = 400;
    await expect(client.createShipment(req)).rejects.toThrowError(new FedExError("FedEx refused the label (PHONENUMBER.EMPTY)."));
    expect(errorCode("nonsense")).toBeUndefined();
  });
});
