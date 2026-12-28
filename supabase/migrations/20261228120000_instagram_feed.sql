-- The Instagram feed on the About page (@knots.raw). One row: the account's access token, pasted once in
-- the dashboard (Settings → Instagram feed), and the latest posts, cached here by the instagram-feed
-- function, which also keeps the token alive. The public never reads this table (the token is secret):
-- the site gets its posts from the function. Only signed-in admins can see or change it.
CREATE TABLE IF NOT EXISTS public.instagram_feed (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  access_token text,
  token_refreshed_at timestamptz,
  username text,
  posts jsonb NOT NULL DEFAULT '[]'::jsonb,
  posts_fetched_at timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.instagram_feed ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can read the Instagram feed" ON public.instagram_feed;
DROP POLICY IF EXISTS "Admins can add the Instagram feed" ON public.instagram_feed;
DROP POLICY IF EXISTS "Admins can change the Instagram feed" ON public.instagram_feed;

CREATE POLICY "Admins can read the Instagram feed"
  ON public.instagram_feed FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "Admins can add the Instagram feed"
  ON public.instagram_feed FOR INSERT
  TO authenticated
  WITH CHECK (id = 1);

CREATE POLICY "Admins can change the Instagram feed"
  ON public.instagram_feed FOR UPDATE
  TO authenticated
  USING (id = 1)
  WITH CHECK (id = 1);

INSERT INTO public.instagram_feed (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS instagram_feed_set_updated_at ON public.instagram_feed;
CREATE TRIGGER instagram_feed_set_updated_at
  BEFORE UPDATE ON public.instagram_feed
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
