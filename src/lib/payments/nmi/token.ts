/** Collect.js returns a single-use payment token in the browser. The prefix keeps other providers' tokens out. Browser-safe. */
export const NMI_TOKEN_PREFIX = "nmi_";
export const encodeNmiToken = (paymentToken: string) => NMI_TOKEN_PREFIX + paymentToken;

export function decodeNmiToken(token: string): string | null {
  if (!token.startsWith(NMI_TOKEN_PREFIX)) return null;
  const body = token.slice(NMI_TOKEN_PREFIX.length);
  return /^[A-Za-z0-9_.-]{8,}$/.test(body) ? body : null;
}
