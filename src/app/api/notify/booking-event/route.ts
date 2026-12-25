import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getUserEmail } from "@/lib/supabase/service";
import { sendEmail } from "@/lib/email/resend";
import {
  bookingApprovedCustomer,
  bookingDeclinedCustomer,
  bookingConfirmationCustomer,
  bookingPaidHost,
} from "@/lib/email/templates";

// Status-change emails for the request-to-book flow: host accepted, host declined, or a paid
// request was confirmed. Unlike /api/notify/booking (one-time, guarded by notified_at), these are
// distinct lifecycle events. RLS scopes the read to a party of the booking (guest or listing owner),
// so only someone involved can trigger them.

type Row = {
  reference: string;
  guest_name: string | null;
  guest_email: string | null;
  start_date: string;
  end_date: string;
  total: number;
  listings: { title: string; created_by: string | null } | null;
};

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const reference = typeof body?.reference === "string" ? body.reference : "";
  const event = typeof body?.event === "string" ? body.event : "";
  if (!reference || !["approved", "declined", "confirmed"].includes(event)) {
    return NextResponse.json({ ok: true });
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("bookings")
    .select("reference,guest_name,guest_email,start_date,end_date,total,listings(title,created_by)")
    .eq("reference", reference)
    .maybeSingle();

  const row = data as unknown as Row | null;
  if (!row) return NextResponse.json({ ok: true }); // not the caller's booking (RLS) or missing
  const listingTitle = row.listings?.title ?? "your booking";

  if (event === "approved" && row.guest_email) {
    const t = bookingApprovedCustomer({
      guestName: row.guest_name,
      listingTitle,
      reference: row.reference,
      startDate: row.start_date,
      endDate: row.end_date,
      total: row.total,
    });
    await sendEmail({ to: row.guest_email, subject: t.subject, html: t.html });
  }

  if (event === "declined" && row.guest_email) {
    const t = bookingDeclinedCustomer({
      guestName: row.guest_name,
      listingTitle,
      reference: row.reference,
      startDate: row.start_date,
      endDate: row.end_date,
    });
    await sendEmail({ to: row.guest_email, subject: t.subject, html: t.html });
  }

  if (event === "confirmed") {
    if (row.guest_email) {
      const t = bookingConfirmationCustomer({
        guestName: row.guest_name,
        listingTitle,
        reference: row.reference,
        startDate: row.start_date,
        endDate: row.end_date,
        total: row.total,
        requestOnly: false,
      });
      await sendEmail({ to: row.guest_email, subject: t.subject, html: t.html });
    }
    const hostEmail = await getUserEmail(row.listings?.created_by);
    if (hostEmail) {
      const t = bookingPaidHost({
        listingTitle,
        guestName: row.guest_name,
        reference: row.reference,
        startDate: row.start_date,
        endDate: row.end_date,
        total: row.total,
      });
      await sendEmail({ to: hostEmail, subject: t.subject, html: t.html });
    }
  }

  return NextResponse.json({ ok: true });
}
