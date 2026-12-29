/** FedEx Ship API request and response shapes. Checked against the FedEx sandbox (create and cancel). */
export type LabelRequest = {
  service: string; weightLb: number; shipDate: string;
  shipper: { company: string; phone: string; street: string; city: string; state: string; postalCode: string };
  recipient: { name: string; phone: string; line1: string; line2?: string; city: string; state: string; postalCode: string };
};
export type Label = { trackingNumber: string; pdfBase64: string };

/** FedEx wants digits only; a leading US "1" is dropped. Null when it is not a 10 digit number. */
export function normalizePhone(v: string | null | undefined): string | null {
  const d = (v ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^\d{10}$/.test(d) ? d : null;
}

export function shipBody(accountNumber: string, r: LabelRequest) {
  return {
    labelResponseOptions: "LABEL",
    accountNumber: { value: accountNumber },
    requestedShipment: {
      shipper: {
        contact: { companyName: r.shipper.company, personName: r.shipper.company, phoneNumber: r.shipper.phone },
        address: { streetLines: [r.shipper.street], city: r.shipper.city, stateOrProvinceCode: r.shipper.state, postalCode: r.shipper.postalCode, countryCode: "US" },
      },
      recipients: [{
        contact: { personName: r.recipient.name.slice(0, 70), phoneNumber: r.recipient.phone },
        address: {
          streetLines: [r.recipient.line1, r.recipient.line2 ?? ""].map((l) => l.trim().slice(0, 35)).filter(Boolean),
          city: r.recipient.city.slice(0, 35), stateOrProvinceCode: r.recipient.state, postalCode: r.recipient.postalCode, countryCode: "US", residential: true,
        },
      }],
      shipDatestamp: r.shipDate,
      serviceType: r.service.toUpperCase(),
      packagingType: "YOUR_PACKAGING",
      pickupType: "USE_SCHEDULED_PICKUP",
      shippingChargesPayment: { paymentType: "SENDER" },
      labelSpecification: { imageType: "PDF", labelStockType: "PAPER_4X6" },
      // Tobacco: an adult must sign. Never optional.
      requestedPackageLineItems: [{ weight: { units: "LB", value: Math.round(r.weightLb * 100) / 100 }, packageSpecialServices: { specialServiceTypes: ["SIGNATURE_OPTION"], signatureOptionType: "ADULT" } }],
    },
  };
}

export function parseShipResponse(body: unknown): Label | null {
  const ts = (body as { output?: { transactionShipments?: { masterTrackingNumber?: unknown; pieceResponses?: { packageDocuments?: { encodedLabel?: unknown }[] }[] }[] } } | null)?.output?.transactionShipments?.[0];
  const trackingNumber = ts?.masterTrackingNumber;
  const pdfBase64 = ts?.pieceResponses?.[0]?.packageDocuments?.[0]?.encodedLabel;
  if (typeof trackingNumber !== "string" || !/^[A-Za-z0-9]{6,34}$/.test(trackingNumber)) return null;
  if (typeof pdfBase64 !== "string" || !pdfBase64.startsWith("JVBER") || pdfBase64.length > 900_000) return null;   // "%PDF"
  return { trackingNumber, pdfBase64 };
}

/** FedEx error codes only (e.g. PHONENUMBER.EMPTY), safe to show staff. */
export function errorCode(text: string): string | undefined {
  try {
    const c = (JSON.parse(text) as { errors?: { code?: unknown }[] }).errors?.[0]?.code;
    return typeof c === "string" && /^[A-Z0-9._-]{1,80}$/i.test(c) ? c : undefined;
  } catch { return undefined; }
}
