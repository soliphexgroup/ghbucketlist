-- GH Bucketlist — REQUEST-TO-BOOK (host approves BEFORE the guest pays)
-- Run this ONCE in the Supabase SQL Editor AFTER marketplace.sql and payment-gating.sql.
-- Safe to re-run: uses "if not exists" / "create or replace" / unschedule-then-schedule throughout.
--
-- Flow this enables (all listing types):
--   1. Guest sends a request      -> booking row created `pending`, UNPAID (holds the dates).
--   2. Host accepts               -> approved_at is set; still `pending` so the dates stay held.
--      Host declines              -> status `declined` (releases the dates), guest never charged.
--   3. Guest pays (Paystack)      -> confirm_approved_booking flips `pending`+approved -> `confirmed`.
--   4. No response / no payment    -> expire_stale_bookings auto-declines and frees the calendar.
--
-- Availability is already correct: listing_booked_ranges counts pending/confirmed/completed as
-- holding a slot, and `declined` is excluded — so an unpaid-but-pending request blocks the dates,
-- and declining/expiring releases them, with no view change needed.

-- ---------------------------------------------------------------------------
-- 1. Approval timestamp -----------------------------------------------------
-- Set when the host accepts a pending request. Status stays `pending` (dates stay held) until the
-- guest pays; approved_at is what the "Pay now" step and the payment-window sweep key off.
-- ---------------------------------------------------------------------------
alter table public.bookings add column if not exists approved_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. Host accept / decline --------------------------------------------------
-- Callable by the signed-in host who OWNS the listing (or an admin). A single payment_reference can
-- cover several rows (multi-room stay), so all pending rows under it are accepted/declined together.
-- Only `pending` rows are touched, so this can never override a confirmed/cancelled booking.
-- ---------------------------------------------------------------------------
create or replace function public.host_respond_to_booking(
  p_payment_reference text,
  p_accept boolean
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_owns boolean;
  v_count int;
begin
  if uid is null then
    raise exception 'You must be signed in.' using errcode = '28000';
  end if;

  -- The caller must own at least one listing that this payment's rows belong to (or be an admin).
  select exists (
    select 1
    from public.bookings b
    join public.listings l on l.id = b.listing_id
    where b.payment_reference = p_payment_reference
      and l.created_by = uid
  ) into v_owns;

  if not v_owns and not public.is_admin() then
    raise exception 'You can only respond to bookings on your own listings.';
  end if;

  if p_accept then
    update public.bookings
      set approved_at = now()
      where payment_reference = p_payment_reference
        and status = 'pending'
        and approved_at is null;
  else
    update public.bookings
      set status = 'declined'::public.booking_status,
          details = coalesce(details, '{}'::jsonb) || jsonb_build_object('declinedBy', 'host')
      where payment_reference = p_payment_reference
        and status = 'pending';
  end if;

  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise exception 'No pending request found for this reference.';
  end if;

  return v_count;
end $$;

grant execute on function public.host_respond_to_booking(text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Confirm an approved request after payment ------------------------------
-- Called server-side (service role) from /api/bookings/pay once Paystack has verified the charge.
-- The guest's "Pay now" transaction gets a NEW Paystack reference, so we re-point the rows to it and
-- require that the verified payment covers the sum of the approved totals, then flip them confirmed.
-- The rows were already `pending` (holding the dates), so no availability re-check is needed.
-- ---------------------------------------------------------------------------
create or replace function public.confirm_approved_booking(
  p_request_payment_reference text,
  p_new_payment_reference text
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_due numeric;
  v_paid int;
  v_count int;
begin
  -- The amount owed = sum of the approved, still-pending rows under the original request reference.
  select coalesce(sum(total), 0) into v_due
  from public.bookings
  where payment_reference = p_request_payment_reference
    and status = 'pending'
    and approved_at is not null;

  if v_due <= 0 then
    raise exception 'No approved request awaiting payment for this reference.';
  end if;

  -- The verified Paystack charge for the new reference must cover it (recorded by /api/paystack/verify).
  select amount_pesewas into v_paid
  from public.verified_payments
  where reference = p_new_payment_reference;

  if v_paid is null then
    raise exception 'Payment not verified.';
  end if;
  if v_paid < round(v_due * 100) then
    raise exception 'Payment does not cover this booking.';
  end if;

  update public.bookings
    set status = 'confirmed'::public.booking_status,
        payment_reference = p_new_payment_reference
    where payment_reference = p_request_payment_reference
      and status = 'pending'
      and approved_at is not null;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Service role only — called from the server after payment is verified. Never grant to the browser.
revoke execute on function public.confirm_approved_booking(text, text) from public;
grant execute on function public.confirm_approved_booking(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Expiry sweep -----------------------------------------------------------
-- Frees the calendar for requests that stall:
--   (a) not accepted within 24h of the request, and
--   (b) accepted but not paid within 24h of acceptance.
-- Both become `declined` (released) with a reason recorded in details for the UI / audit.
-- ---------------------------------------------------------------------------
create or replace function public.expire_stale_bookings()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  -- (a) Requests the host never answered.
  update public.bookings
    set status = 'declined'::public.booking_status,
        details = coalesce(details, '{}'::jsonb) || jsonb_build_object('expired', 'no_response')
    where status = 'pending'
      and approved_at is null
      and created_at < now() - interval '24 hours';

  -- (b) Approved requests the guest never paid for.
  update public.bookings
    set status = 'declined'::public.booking_status,
        details = coalesce(details, '{}'::jsonb) || jsonb_build_object('expired', 'unpaid')
    where status = 'pending'
      and approved_at is not null
      and approved_at < now() - interval '24 hours';

  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke execute on function public.expire_stale_bookings() from public;
grant execute on function public.expire_stale_bookings() to service_role;

-- ---------------------------------------------------------------------------
-- 5. Schedule the sweep (Supabase pg_cron) ----------------------------------
-- Runs hourly, straight in the database (no HTTP needed). Unschedule-then-schedule = safe re-run.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;

select cron.unschedule('expire-stale-bookings')
where exists (select 1 from cron.job where jobname = 'expire-stale-bookings');

select cron.schedule(
  'expire-stale-bookings',
  '0 * * * *',
  $$ select public.expire_stale_bookings(); $$
);

-- Handy checks:
--   select * from cron.job;                                                   -- see the schedule
--   select * from cron.job_run_details order by start_time desc limit 10;     -- recent runs
--   select public.expire_stale_bookings();                                    -- run the sweep now
--   select cron.unschedule('expire-stale-bookings');                          -- turn it off
