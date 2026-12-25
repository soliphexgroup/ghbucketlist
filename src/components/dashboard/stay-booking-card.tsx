"use client";

import Image from "next/image";
import Link from "next/link";
import { MapPin } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cancelStayBooking, type StoredStayBooking } from "@/lib/stay-bookings-store";
import { guestCancelPendingRequest } from "@/lib/db-booking-actions";
import { hasReviewed } from "@/lib/reviews-store";
import { WriteReviewDialog } from "@/components/dashboard/write-review-dialog";
import { PayNowButton } from "@/components/dashboard/pay-now-button";
import { formatGHS } from "@/lib/format";
import { cn } from "@/lib/utils";

const statusStyles: Record<StoredStayBooking["status"], string> = {
  confirmed: "bg-success/10 text-success",
  pending_request: "bg-brand-coral/10 text-brand-coral",
  declined: "bg-destructive/10 text-destructive",
  cancelled: "bg-destructive/10 text-destructive",
  completed: "bg-secondary text-secondary-foreground",
};

const statusLabels: Record<StoredStayBooking["status"], string> = {
  confirmed: "Confirmed",
  pending_request: "Awaiting host",
  declined: "Declined",
  cancelled: "Cancelled",
  completed: "Completed",
};

export function StayBookingCard({ booking }: { booking: StoredStayBooking }) {
  const checkIn = new Date(booking.checkInISO);
  const checkOut = new Date(booking.checkOutISO);
  const canCancel = booking.status === "confirmed" || booking.status === "pending_request";
  const awaitingPayment = booking.status === "pending_request" && !!booking.approvedAtISO;
  const isPendingRequest = booking.status === "pending_request";

  async function handleCancel() {
    // A pending (unpaid) request is cancelled straight in the DB so the dates free immediately.
    if (isPendingRequest) {
      const res = await guestCancelPendingRequest(booking.paymentReference ?? booking.reference);
      if (res.ok) {
        window.location.reload();
        return;
      }
    }
    cancelStayBooking(booking.reference);
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border p-4 sm:flex-row">
      <Link href={`/stay/${booking.propertySlug}`} className="relative h-40 shrink-0 overflow-hidden rounded-xl sm:h-auto sm:w-40">
        <Image src={booking.propertyImage} alt={booking.propertyTitle} fill className="object-cover" />
      </Link>

      <div className="flex flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <Link href={`/stay/${booking.propertySlug}`} className="font-heading text-base font-semibold text-foreground hover:text-primary">
              {booking.propertyTitle}
            </Link>
            <p className="text-sm text-muted-foreground">{booking.hostName}</p>
          </div>
          <Badge className={cn("capitalize", awaitingPayment ? "bg-primary/10 text-primary" : statusStyles[booking.status])}>
            {awaitingPayment ? "Accepted — pay now" : statusLabels[booking.status]}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>
            {checkIn.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} →{" "}
            {checkOut.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
          </span>
          <span className="flex items-center gap-1">
            <MapPin className="size-3.5" />
            {booking.neighbourhood}
          </span>
        </div>

        <p className="text-sm text-muted-foreground">
          {booking.nights} night{booking.nights > 1 ? "s" : ""} · {booking.guestsAdults + booking.guestsChildren} guest
          {booking.guestsAdults + booking.guestsChildren > 1 ? "s" : ""}
          {(booking.rooms ?? 1) > 1 && ` · ${booking.rooms} rooms`} · {formatGHS(booking.total)}
        </p>

        {awaitingPayment && (
          <div className="mt-2">
            <PayNowButton
              paymentReference={booking.paymentReference ?? booking.reference}
              rowReference={booking.reference}
              amountGHS={booking.total}
              listingId={booking.propertyId}
              kind="stay"
            />
          </div>
        )}

        {canCancel && (
          <div className="mt-2">
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" className="text-destructive hover:text-destructive">
                  Cancel
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Cancel this stay?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {isPendingRequest
                      ? `This cancels your request for ${booking.propertyTitle} and frees the dates right away. You haven't been charged.`
                      : `This will cancel your booking at ${booking.propertyTitle}. Refund eligibility depends on the property's cancellation policy.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep booking</AlertDialogCancel>
                  <AlertDialogAction onClick={handleCancel}>
                    Yes, cancel
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        )}

        {booking.status === "completed" && (
          <div className="mt-2">
            {hasReviewed(booking.reference) ? (
              <Badge variant="secondary">Reviewed</Badge>
            ) : (
              <WriteReviewDialog
                bookingReference={booking.reference}
                listingId={booking.propertyId}
                kind="stay"
                listingTitle={booking.propertyTitle}
                listingImage={booking.propertyImage}
                listingSlug={booking.propertySlug}
              >
                <Button size="sm">Write a review</Button>
              </WriteReviewDialog>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
