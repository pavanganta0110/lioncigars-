export type NmiConfig = { securityKey: string; tokenizationKey: string; signingKey: string; liveHost: string };

export function nmiConfigFromEnv(env: Record<string, string | undefined>): NmiConfig {
  const t = (v: string | undefined) => (v ?? "").trim();
  return {
    securityKey: t(env.NMI_SECURITY_KEY), tokenizationKey: t(env.NMI_TOKENIZATION_KEY), signingKey: t(env.NMI_WEBHOOK_SIGNING_KEY),
    // Only for resellers that give their own gateway address. A bare hostname, never a URL.
    liveHost: t(env.NMI_GATEWAY_HOST).toLowerCase(),
  };
}

/** Configured = every key present. The signing key is required so a webhook can never be accepted unsigned. */
export function nmiConfigured(c: NmiConfig): boolean {
  const hostOk = c.liveHost === "" || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(c.liveHost);
  return c.securityKey.length >= 16 && c.tokenizationKey.length >= 8 && c.signingKey.length >= 8 && hostOk;
}

/**
 * Anything short of the live gates talks to NMI's sandbox host, where live keys do not work: a test setup cannot
 * charge a real card. NMI_GATEWAY_HOST therefore applies to live mode only.
 */
const SANDBOX = "sandbox.nmi.com";
export const nmiApiBase = (mode: "sandbox" | "live", c: NmiConfig) => `https://${mode === "live" ? c.liveHost || "secure.networkmerchants.com" : SANDBOX}/api`;
export const nmiCollectJsUrl = (mode: "sandbox" | "live", c: NmiConfig) => `https://${mode === "live" ? c.liveHost || "secure.nmi.com" : SANDBOX}/token/Collect.js`;
