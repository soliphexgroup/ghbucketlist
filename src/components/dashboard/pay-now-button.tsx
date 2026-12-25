"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatGHS } from "@/lib/format";
import { usePayForApprovedBooking } from "@/lib/db-booking-actions";
import { useAuth } from "@/lib/auth-context";

/**
 * Shown on a guest's booking card once the host has accepted the request. Runs Paystack, confirms
 * the booking server-side, then reloads so the card reflects its new "confirmed" state.
 */
export function PayNowButton({
  paymentReference,
  rowReference,
  amountGHS,
  listingId,
  kind,
}: {
  paymentReference: string;
  rowReference: string;
  amountGHS: number;
  listingId: string;
  kind: "stay" | "car" | "experience";
}) {
  const pay = usePayForApprovedBooking();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onClick() {
    if (!user?.email) {
      setError("Please sign in again to pay.");
      return;
    }
    setBusy(true);
    setError("");

    // The amount due is the sum of all approved rows under this reference (a multi-room stay has
    // several). Fall back to this card's own total if the lookup fails.
    let due = amountGHS;
    try {
      const r = await fetch(`/api/bookings/pay?ref=${encodeURIComponent(paymentReference)}`);
      const j = (await r.json().catch(() => null)) as { ok?: boolean; due?: number } | null;
      if (j?.ok && typeof j.due === "number" && j.due > 0) due = j.due;
    } catch {
      // keep the fallback amount
    }

    const res = await pay({
      requestPaymentReference: paymentReference,
      rowReference,
      email: user.email,
      amountGHS: due,
      metadata: { listingId, kind },
    });
    setBusy(false);
    if (res.ok) {
      window.location.reload();
      return;
    }
    if (res.message) setError(res.message); // empty message = user cancelled Paystack; stay quiet
  }

  return (
    <div className="flex flex-col gap-1">
      <Button size="sm" onClick={onClick} disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : `Pay ${formatGHS(amountGHS)} to confirm`}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
