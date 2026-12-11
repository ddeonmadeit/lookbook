-- RSVPs by phone number instead of email (changed on 11 Dec 2026, while the
-- list was still empty).
--
-- Numbers are stored in international form (+61412345678), tidied the same
-- way as everywhere else on the site (public.contact_phone_key, phoneKey in
-- src/lib/contacts.ts), so one number is one person whichever way it was
-- typed: 0412 345 678, 412345678, +61 0412 345 678.

ALTER TABLE public.event_rsvps DROP CONSTRAINT IF EXISTS event_rsvps_event_email_key;
ALTER TABLE public.event_rsvps DROP COLUMN IF EXISTS email;
ALTER TABLE public.event_rsvps
  ADD COLUMN IF NOT EXISTS phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{7,14}$');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_rsvps_event_phone_key') THEN
    ALTER TABLE public.event_rsvps ADD CONSTRAINT event_rsvps_event_phone_key UNIQUE (event, phone);
  END IF;
END $$;
