-- Applications to present at an event: first for Unpopular Opinions Night at
-- Knots 3rd Space (event "k3s-2026-opinions", the night of Sun 20 Dec 2026).
-- People apply on the event page ("Be a presenter"), through the k3s-tickets
-- function: it checks the details and keeps one application per phone number per
-- event (applying again updates it). Nothing on the site can write here directly.
--
-- Personal data: only signed-in dashboard users can read the applications or
-- remove one.

CREATE TABLE IF NOT EXISTS public.presenter_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event text NOT NULL CHECK (event <> ''),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- International form (+61412345678), tidied like event_rsvps.phone.
  phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  instagram text CHECK (instagram IS NULL OR instagram ~ '^@[A-Za-z0-9._]{1,30}$'),
  -- What they'd talk about.
  topic text NOT NULL CHECK (char_length(topic) BETWEEN 1 AND 500),
  -- Whether they plan a slideshow (there's a projector).
  slideshow boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event, phone)
);

CREATE INDEX IF NOT EXISTS presenter_applications_event_created_at ON public.presenter_applications (event, created_at);

ALTER TABLE public.presenter_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Dashboard users read applications" ON public.presenter_applications;
CREATE POLICY "Dashboard users read applications" ON public.presenter_applications
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Dashboard users remove applications" ON public.presenter_applications;
CREATE POLICY "Dashboard users remove applications" ON public.presenter_applications
  FOR DELETE TO authenticated USING (true);

-- The site (anon) gets nothing; applications are added by the function (service role).
REVOKE ALL ON public.presenter_applications FROM anon, authenticated;
GRANT SELECT, DELETE ON public.presenter_applications TO authenticated;
