"use client";

import { useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { usePaystackCheckout } from "@/hooks/use-paystack-checkout";
import { notifyBookingEvent } from "@/lib/email/notify";

export type ActionResult = { ok: true } | { ok: false; message: string };

/**
 * Guest-side: pay for a request the host has already approved. Runs Paystack inline, then calls the
 * server to confirm the booking (which re-checks that the verified payment covers the total).
 * A silent cancel returns { ok: false, message: "" } so the caller can simply do nothing.
 */
export function usePayForApprovedBooking() {
  const checkout = usePaystackCheckout();
  return useCallback(
    async (opts: {
      requestPaymentReference: string;
      rowReference: string;
      email: string;
      amountGHS: number;
      metadata?: Record<string, unknown>;
    }): Promise<ActionResult> => {
      const result = await checkout({
        email: opts.email,
        amountGHS: opts.amountGHS,
        metadata: opts.metadata,
      });
      if (!result.success) {
        if (result.reason === "cancelled") return { ok: false, message: "" };
        return { ok: false, message: result.message ?? "Payment could not be completed." };
      }

      const res = await fetch("/api/bookings/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestPaymentReference: opts.requestPaymentReference,
          newPaymentReference: result.reference,
        }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
      if (res.ok && json?.ok) {
        void notifyBookingEvent(opts.rowReference, "confirmed");
        return { ok: true };
      }
      return {
        ok: false,
        message: json?.message ?? "Your payment went through but we couldn't confirm it. Contact support with your reference.",
      };
    },
    [checkout]
  );
}

/**
 * Host-side: accept or decline a pending request. Validated server-side by host_respond_to_booking
 * (the caller must own the listing). `paymentReference` groups all rows of one booking; `rowReference`
 * is just used to address the guest's notification email.
 */
export async function hostRespondToBooking(
  paymentReference: string,
  rowReference: string,
  accept: boolean
): Promise<ActionResult> {
  const supabase = createClient();
  const { error } = await supabase.rpc("host_respond_to_booking", {
    p_payment_reference: paymentReference,
    p_accept: accept,
  });
  if (error) return { ok: false, message: error.message || "Could not update the request." };
  void notifyBookingEvent(rowReference, accept ? "approved" : "declined");
  return { ok: true };
}

/**
 * Guest-side: cancel a still-pending request (awaiting the host, or approved but not yet paid).
 * Sets the row(s) under this payment reference to `cancelled`, which the availability view excludes
 * — so the dates are freed immediately rather than waiting for the 24h expiry sweep. Unpaid by
 * definition, so no refund is involved. RLS lets the guest update their own bookings.
 */
export async function guestCancelPendingRequest(paymentReference: string): Promise<ActionResult> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Please sign in." };
  const { error } = await supabase
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("payment_reference", paymentReference)
    .eq("user_id", user.id)
    .eq("status", "pending");
  if (error) return { ok: false, message: error.message || "Could not cancel the request." };
  return { ok: true };
}

/** Host-side: mark a confirmed booking completed. RLS lets a listing's owner update its bookings. */
export async function hostMarkCompleted(rowReference: string): Promise<ActionResult> {
  const supabase = createClient();
  const { error } = await supabase
    .from("bookings")
    .update({ status: "completed" })
    .eq("reference", rowReference);
  if (error) return { ok: false, message: error.message || "Could not update the booking." };
  return { ok: true };
}
