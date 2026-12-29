"use client";
import { useEffect, useState } from "react";
import { encodeNmiToken } from "@/lib/payments/nmi/token";

type CollectConfig = Record<string, unknown>;
type Collect = { configure(c: CollectConfig): void; startPaymentRequest(): void };
const FIELDS = { ccnumber: "card number", ccexp: "expiry date", cvv: "security code" } as const;
type Field = keyof typeof FIELDS;

// One card form is on screen at a time, so its state lives here where the submit handler can reach it.
let ready = false;
let valid: Partial<Record<Field, boolean>> = {};
let waiting: { resolve(token: string): void; reject(e: Error): void } | null = null;

function settle(token: string | undefined, message: string) {
  const w = waiting;
  waiting = null;
  if (!w) return;
  if (token) w.resolve(encodeNmiToken(token));
  else w.reject(new Error(message));
}

/** Asks NMI for a single-use token for whatever is in its card frames. */
export function nmiTokenize(): Promise<string> {
  const collect = (window as unknown as { CollectJS?: Collect }).CollectJS;
  if (!ready || !collect) return Promise.reject(new Error("The card fields are still loading. Please try again in a moment."));
  const bad = (Object.keys(FIELDS) as Field[]).find((f) => !valid[f]);
  if (bad) return Promise.reject(new Error(`Check the ${FIELDS[bad]}.`));
  if (waiting) return Promise.reject(new Error("Your card is already being processed."));
  return new Promise((resolve, reject) => {
    waiting = { resolve, reject };
    collect.startPaymentRequest();
  });
}

const SCRIPT_ID = "nmi-collect";
const box = { display: "block", minHeight: 44 } as const;

/** Collect.js draws each card input as a frame served by NMI inside these boxes. */
export function NmiFields({ tokenizer }: { tokenizer: { scriptUrl: string; tokenizationKey: string } }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const configure = () => {
      const collect = (window as unknown as { CollectJS?: Collect }).CollectJS;
      if (!live) return;
      if (!collect) { setFailed(true); return; }
      const input = { color: "#111111", "background-color": "#ffffff", "font-size": "16px", height: "44px", padding: "0 10px", border: "1px solid #999999", "border-radius": "4px" };
      collect.configure({
        variant: "inline",
        paymentSelector: "#nmi-unused",   // our own form submit starts the request
        customCss: input,
        fields: {
          ccnumber: { selector: "#nmi-ccnumber", title: "Card number", placeholder: "Card number" },
          ccexp: { selector: "#nmi-ccexp", title: "Expiry date", placeholder: "MM / YY" },
          cvv: { selector: "#nmi-cvv", title: "Security code", placeholder: "CVV", display: "required" },
        },
        fieldsAvailableCallback: () => { ready = true; },
        validationCallback: (field: Field, status: boolean) => { valid[field] = status; },
        timeoutDuration: 15000,
        timeoutCallback: () => settle(undefined, "The payment processor did not answer. Please try again."),
        callback: (r: { token?: string }) => settle(r.token, "We could not read those card details. Please check them and try again."),
      });
    };
    ready = false;
    valid = {};
    const existing = document.querySelector<HTMLScriptElement>(`#${SCRIPT_ID}`);
    if (existing && (window as unknown as { CollectJS?: Collect }).CollectJS) configure();
    else {
      existing?.remove();
      const s = document.createElement("script");
      s.src = tokenizer.scriptUrl;
      s.id = SCRIPT_ID;   // never a data- marker: Collect.js reads every data- attribute as a setting and throws on unknown ones
      s.setAttribute("data-tokenization-key", tokenizer.tokenizationKey);
      s.setAttribute("data-variant", "inline");
      s.onload = configure;
      s.onerror = () => { if (live) setFailed(true); };
      document.head.appendChild(s);
    }
    return () => { live = false; ready = false; settle(undefined, "Payment was cancelled."); };
  }, [tokenizer.scriptUrl, tokenizer.tokenizationKey]);

  return (
    <div className="form-grid">
      {failed && <p className="wide notice notice-error" role="alert">We could not reach the payment processor. Please reload the page.</p>}
      <div className="wide">Card number<div id="nmi-ccnumber" style={box} /></div>
      <div>Expiry (MM/YY)<div id="nmi-ccexp" style={box} /></div>
      <div>Security code<div id="nmi-cvv" style={box} /></div>
    </div>
  );
}
