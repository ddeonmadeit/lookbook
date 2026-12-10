-- RSVPs: free-entry guest lists for events on the site, one row per person.
-- First used for the BLEKO Takeover at Knots 3rd Space (event
-- "k3s-2026-bleko", the night of Sat 19 Dec 2026).
--
-- People RSVP on the event page, through the k3s-tickets function: it checks
-- the details, keeps one RSVP per email per event and stops when the list is
-- full. Nothing on the site can write here directly.
--
-- Personal data: only signed-in dashboard users can read the list, check
-- people in at the door, or take a name off it.

CREATE TABLE IF NOT EXISTS public.event_rsvps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event text NOT NULL CHECK (event <> ''),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- Stored lowercased, so nobody is on a list twice.
  email text NOT NULL CHECK (email = lower(email) AND email LIKE '%_@_%._%'),
  instagram text CHECK (instagram IS NULL OR instagram ~ '^@[A-Za-z0-9._]{1,30}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_in_at timestamptz,
  UNIQUE (event, email)
);

CREATE INDEX IF NOT EXISTS event_rsvps_event_created_at ON public.event_rsvps (event, created_at);

ALTER TABLE public.event_rsvps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Dashboard users read RSVPs" ON public.event_rsvps;
CREATE POLICY "Dashboard users read RSVPs" ON public.event_rsvps
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Dashboard users check people in" ON public.event_rsvps;
CREATE POLICY "Dashboard users check people in" ON public.event_rsvps
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Dashboard users take names off" ON public.event_rsvps;
CREATE POLICY "Dashboard users take names off" ON public.event_rsvps
  FOR DELETE TO authenticated USING (true);

-- The site (anon) gets nothing; the dashboard can read, remove, and change only
-- the check-in time. RSVPs themselves are added by the function (service role).
REVOKE ALL ON public.event_rsvps FROM anon, authenticated;
GRANT SELECT, DELETE ON public.event_rsvps TO authenticated;
GRANT UPDATE (checked_in_at) ON public.event_rsvps TO authenticated;
