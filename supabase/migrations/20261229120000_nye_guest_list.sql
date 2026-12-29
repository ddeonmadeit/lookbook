-- NYE's free guest list: a secret link the owner sends to the people they want
-- in for free (knotsss.com/nye/?guest=<code>). Whoever opens it can put their
-- name down, at most max_guests people in all (20). Guests are kept in
-- public.event_rsvps under the event 'nye-2026-guests', apart from the tickets
-- (they don't use any up), with the door check-in like any guest list.
--
-- The code is the only key. It's never in the site's code or in this repo: it's
-- made at random by the database, below. The page shows nothing about a guest
-- list without it, and the nye-tickets function checks it and counts the places.
-- Only signed-in dashboard users can see the link, or swap its code for a new
-- one (which stops the old link at once; people already on the list stay).

CREATE TABLE IF NOT EXISTS public.guest_list_links (
  event text PRIMARY KEY CHECK (event <> ''),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{24,64}$'),
  max_guests integer NOT NULL CHECK (max_guests >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.guest_list_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Dashboard users read guest list links" ON public.guest_list_links;
CREATE POLICY "Dashboard users read guest list links" ON public.guest_list_links
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Dashboard users replace guest list links" ON public.guest_list_links;
CREATE POLICY "Dashboard users replace guest list links" ON public.guest_list_links
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

-- The site (anon) gets nothing; the dashboard can read a link and change only its code.
REVOKE ALL ON public.guest_list_links FROM anon, authenticated;
GRANT SELECT ON public.guest_list_links TO authenticated;
GRANT UPDATE (code) ON public.guest_list_links TO authenticated;

DROP TRIGGER IF EXISTS guest_list_links_set_updated_at ON public.guest_list_links;
CREATE TRIGGER guest_list_links_set_updated_at
  BEFORE UPDATE ON public.guest_list_links
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- The NYE link: 20 places, with a random 32-character code (192 bits).
INSERT INTO public.guest_list_links (event, code, max_guests)
VALUES ('nye-2026-guests', translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), 20)
ON CONFLICT (event) DO NOTHING;
