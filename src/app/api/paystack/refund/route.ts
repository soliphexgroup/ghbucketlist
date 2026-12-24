import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

// Admin-only: cancel a booking and refund the guest through Paystack. Authorization is checked via
// the caller's session (is_admin()); the refund calls Paystack with the server-only secret key; the
// booking is marked cancelled (service role) only AFTER the refund succeeds, so money and status
// never drift. A booking with no upfront payment (e.g. an unpaid request) is simply cancelled.

type BookingRow = {
  reference: string;
  status: string;
  total: number;
  payment_reference: string | null;
  details: Record<string, unknown> | null;
};

type PaystackRefundResponse = {
  status: boolean;
  message: string;
  data?: { status?: string; amount?: number };
};

export async function POST(request: Request) {
  // 1) Authorize — the caller must be an admin.
  const supabase = await createClient();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (isAdmin !== true) {
    return NextResponse.json({ ok: false, message: "Admin only." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const reference = typeof body?.reference === "string" ? body.reference : "";
  if (!reference) {
    return NextResponse.json({ ok: false, message: "Missing booking reference." }, { status: 400 });
  }

  const svc = createServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, message: "Server is not configured." }, { status: 500 });
  }

  // 2) Load the authoritative booking row (service role).
  const { data } = await svc
    .from("bookings")
    .select("reference,status,total,payment_reference,details")
    .eq("reference", reference)
    .maybeSingle();
  const booking = data as unknown as BookingRow | null;
  if (!booking) {
    return NextResponse.json({ ok: false, message: "Booking not found." }, { status: 404 });
  }
  if (booking.status === "cancelled" || booking.status === "declined") {
    return NextResponse.json({ ok: false, message: "This booking is already cancelled." }, { status: 409 });
  }

  // 3) Refund through Paystack when the booking was actually paid upfront. A request-only booking
  // (pending, no payment) is cancelled without a refund.
  const wasPaid =
    Boolean(booking.payment_reference) &&
    (booking.status === "confirmed" || booking.status === "completed");

  let refunded = false;
  let refundInfo: Record<string, unknown> | null = null;

  if (wasPaid) {
    const secretKey = process.env.PAYSTACK_SECRET_KEY;
    if (!secretKey || !secretKey.startsWith("sk_")) {
      return NextResponse.json(
        { ok: false, message: "Paystack is not configured on the server." },
        { status: 500 }
      );
    }
    // Refund exactly this booking's amount (handles payments that cover more than one booking).
    const amountPesewas = Math.round(Number(booking.total) * 100);
    const paystackRes = await fetch("https://api.paystack.co/refund", {
      method: "POST",
      headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ transaction: booking.payment_reference, amount: amountPesewas }),
    });
    const result = (await paystackRes.json().catch(() => null)) as PaystackRefundResponse | null;
    const alreadyRefunded = /already|fully\s*refund|has been refunded/i.test(result?.message ?? "");

    if (paystackRes.ok && result?.status) {
      refunded = true;
      refundInfo = { amountPesewas, paystackStatus: result.data?.status ?? "pending", message: result.message };
    } else if (alreadyRefunded) {
      refunded = true;
      refundInfo = { amountPesewas, note: result?.message };
    } else {
      // Refund failed — do NOT cancel, so money and status stay consistent.
      return NextResponse.json(
        { ok: false, message: result?.message || "Paystack could not process the refund." },
        { status: 502 }
      );
    }
  }

  // 4) Mark the booking cancelled, recording the cancellation/refund metadata.
  const newDetails = {
    ...(booking.details ?? {}),
    cancellation: { at: new Date().toISOString(), by: "admin", refunded, refund: refundInfo },
  };
  const { error: updErr } = await svc
    .from("bookings")
    .update({ status: "cancelled", details: newDetails } as never)
    .eq("reference", reference);
  if (updErr) {
    return NextResponse.json(
      {
        ok: false,
        refunded,
        message: `The refund ${refunded ? "went through" : "was skipped"}, but updating the booking failed: ${updErr.message}. Please re-check this booking.`,
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    refunded,
    message: refunded
      ? "Booking cancelled and the payment was refunded through Paystack."
      : "Booking cancelled. There was no upfront payment on file to refund.",
  });
}
