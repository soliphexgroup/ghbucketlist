"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "ghbucketlist:stay-bookings";
const CHANGE_EVENT = "ghbucketlist:stay-bookings-changed";
const EMPTY: StoredStayBooking[] = [];

export type StayBookingStatus = "confirmed" | "pending_request" | "declined" | "cancelled" | "completed";

export type StoredStayBooking = {
  reference: string;
  propertyId: string;
  propertySlug: string;
  propertyTitle: string;
  propertyImage: string;
  hostName: string;
  neighbourhood: string;
  city: string;
  /**
   * The guest, from the host's side. A guest's own live booking is their own, so these
   * stay empty (shown as "You" on the host dashboard); seeded host-side demo bookings fill them.
   */
  guestName?: string;
  guestEmail?: string;
  guestAvatar?: string;
  checkInISO: string;
  checkOutISO: string;
  nights: number;
  guestsAdults: number;
  guestsChildren: number;
  /** Optional: bookings saved before rooms were selectable don't carry it. */
  rooms?: number;
  /** Hotels only: the room types booked. Whole-unit stays have no selection to record. */
  roomSelections?: { name: string; qty: number; pricePerNight: number }[];
  /** The property's "from" price. For hotels the real rates live on roomSelections. */
  nightlyRate: number;
  cleaningFee: number;
  total: number;
  bookingType: "instant" | "request";
  status: StayBookingStatus;
  /** Set once the host approves a request; the guest can then pay to confirm. */
  approvedAtISO?: string | null;
  /** The payment reference the pending request was created under (used by the Pay-now step). */
  paymentReference?: string;
  createdAtISO: string;
};

let cache: StoredStayBooking[] | null = null;

function readStayBookings(): StoredStayBooking[] {
  if (typeof window === "undefined") return EMPTY;
  if (cache) return cache;
  try {
    cache = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
  } catch {
    cache = [];
  }
  return cache ?? EMPTY;
}

function writeStayBookings(bookings: StoredStayBooking[]) {
  cache = bookings;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bookings));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function addStayBooking(booking: StoredStayBooking) {
  writeStayBookings([booking, ...readStayBookings()]);
}

export function cancelStayBooking(reference: string) {
  writeStayBookings(
    readStayBookings().map((b) => (b.reference === reference ? { ...b, status: "cancelled" as const } : b))
  );
}

function subscribe(callback: () => void) {
  function handleExternalChange() {
    cache = null;
    callback();
  }
  window.addEventListener("storage", handleExternalChange);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", handleExternalChange);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

function getServerSnapshot(): StoredStayBooking[] {
  return EMPTY;
}

export function useStayBookings(): StoredStayBooking[] {
  return useSyncExternalStore(subscribe, readStayBookings, getServerSnapshot);
}
