-- NYE's secret ticket links (31 Dec): links the owner sends, knotsss.com/nye/?access=<code>, that sell
-- tickets at an earlier release's price to whoever has one, after every public release was marked sold
-- out: $40 third-release tickets (3 of them) and $20 second-release tickets (5). max_guests is how many
-- tickets a link sells; they come out of the fourth release's places, so the event's total doesn't
-- change. Kept beside the guest list's link in public.guest_list_links, with the same rules: each code
-- is made at random here and is never in the site's code or this repo, only signed-in dashboard users
-- can see one or swap it for a new one, and the nye-tickets function checks it.
INSERT INTO public.guest_list_links (event, code, max_guests)
VALUES
  ('nye-2026-link-40', translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), 3),
  ('nye-2026-link-20', translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), 5)
ON CONFLICT (event) DO NOTHING;
