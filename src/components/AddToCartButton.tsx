"use client";
import { useFormStatus } from "react-dom";

/** One press adds one box: the second click of a double-click is ignored, and the button locks while adding. */
export function AddToCartButton() {
  const { pending } = useFormStatus();
  return (
    <button className="btn" type="submit" disabled={pending} onClick={(e) => { if (e.detail > 1) e.preventDefault(); }}>
      {pending ? "Adding…" : "Add to Cart"}
    </button>
  );
}
