import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

// Confirms a request the host has ALREADY approved, after the guest pays for it. The guest's
// "Pay now" runs Paystack inline (which posts /api/paystack/verify → verified_payments), then calls
// this with the original request reference and the new Paystack reference. We authorise the caller
// as the booking's owner, then let confirm_approved_booking (service role) check that the verified
// payment covers the total and flip the pending+approved rows to `confirmed`.

type Body = {
  requestPaymentReference?: string;
  newPaymentReference?: string;
};

// Returns the exact amount due for an approved request (sum of all approved, still-pending rows
// under the reference — a multi-room stay has several). The caller must own the rows (RLS).
export async function GET(request: Request) {
  const ref = new URL(request.url).searchParams.get("ref") ?? "";
  if (!ref) return NextResponse.json({ ok: false, due: 0 }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, due: 0 }, { status: 401 });

  const { data } = await supabase
    .from("bookings")
    .select("total")
    .eq("payment_reference", ref)
    .eq("user_id", user.id)
    .eq("status", "pending")
    .not("approved_at", "is", null);

  const due = ((data ?? []) as { total: number }[]).reduce((sum, r) => sum + Number(r.total), 0);
  return NextResponse.json({ ok: true, due });
}

export async function POST(request: Request) {
  const b = (await request.json().catch(() => null)) as Body | null;
  const requestRef = b?.requestPaymentReference ?? "";
  const newRef = b?.newPaymentReference ?? "";
  if (!requestRef || !newRef) {
    return NextResponse.json({ ok: false, message: "Missing payment references." }, { status: 400 });
  }

  // Identify the caller and confirm the pending, approved rows are theirs (RLS returns only own).
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Please sign in." }, { status: 401 });
  }

  const { data: owned } = await supabase
    .from("bookings")
    .select("reference")
    .eq("payment_reference", requestRef)
    .eq("user_id", user.id)
    .eq("status", "pending")
    .not("approved_at", "is", null)
    .limit(1);

  if (!owned || owned.length === 0) {
    return NextResponse.json(
      { ok: false, message: "No approved request awaiting payment was found." },
      { status: 404 }
    );
  }

  const svc = createServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, message: "Payments are not configured on the server yet." }, { status: 500 });
  }

  // Untyped service client (no generated Database types) — the RPC args cast.
  const { data, error } = await svc.rpc("confirm_approved_booking", {
    p_request_payment_reference: requestRef,
    p_new_payment_reference: newRef,
  } as never);

  if (error) {
    const msg = error.message || "Could not confirm the booking.";
    const payment = /payment (not verified|does not cover)/i.test(msg);
    return NextResponse.json({ ok: false, message: msg }, { status: payment ? 402 : 400 });
  }

  return NextResponse.json({ ok: true, confirmed: data ?? 0 });
}
