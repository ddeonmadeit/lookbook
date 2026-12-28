-- The About page's Instagram feed can come from Behold (behold.so), which connects to @knots.raw with an
-- Instagram login: no Facebook account needed. Its JSON feed link is pasted in the dashboard (Settings →
-- Instagram feed) and fetched by the instagram-feed function at most hourly. Admin-only, like the rest of
-- the row. (access_token stays, for a direct Instagram API token from a Meta developer app.)
ALTER TABLE public.instagram_feed ADD COLUMN IF NOT EXISTS feed_url text;
