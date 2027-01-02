-- Additive booking snapshot; the public package catalogue remains unchanged.
ALTER TABLE public.manual_bookings ADD COLUMN IF NOT EXISTS package_details jsonb;
COMMENT ON COLUMN public.manual_bookings.package_details IS 'Per-booking package snapshot: custom name, base price, duration and optional additional services. Null for legacy bookings.';
