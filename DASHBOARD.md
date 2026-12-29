# Backend Product Dashboard

This storefront can source products two ways:

- **Manual** (default) — you add/manage products yourself in an admin dashboard,
  backed by Supabase. Checkout records orders for you to fulfil.
- **Shopify** — the storefront pulls products from the Shopify Storefront API and
  uses Shopify's hosted checkout (the original behaviour).

You switch between them in the dashboard (**Settings → Product source**). It ships
set to **manual**, so Shopify is optional and off by default.

## How it works

- `src/lib/products.ts` is a single product source used by the storefront. It
  reads the active source from `store_settings` and returns products in the same
  shape regardless of source, so the storefront UI is unchanged.
- `src/stores/settingsStore.ts` loads/saves store settings (source + Shopify
  connection).
- Manual products, store settings, and orders live in Supabase
  (`supabase/migrations/20260630120000_manual_products_dashboard.sql`).
- The cart (`src/stores/cartStore.ts`) is source-aware: in manual mode it's a
  local cart and checkout goes to `/checkout`; in Shopify mode it uses Shopify's
  cart + checkout.

## One-time setup

1. **Apply the database migration** to your Supabase project. Either:
   - Supabase CLI: `supabase db push`, or
   - Paste the SQL from
     `supabase/migrations/20260630120000_manual_products_dashboard.sql` into the
     Supabase SQL editor and run it.

   This creates the `products`, `store_settings`, and `orders` tables (with row
   level security), seeds the settings row to `manual`, and creates a public
   `product-images` storage bucket.

2. **Create your admin account.** In the Supabase dashboard go to
   **Authentication → Users → Add user**, and create your owner email/password.

3. **Disable public sign-ups** so nobody else can reach the dashboard:
   **Authentication → Providers → Email → turn off "Allow new users to sign up"**.
   (RLS already restricts all product/settings/order writes to authenticated
   users; disabling sign-ups means only accounts you create can write.)

## Using the dashboard

Go to `/admin` (you'll be redirected to `/admin/login` if signed out).

- **Products** — add, edit, delete products. Each product has a title, handle,
  price, description, images (paste a URL or upload a file to Supabase Storage),
  and optional options like Size/Color (comma-separated values). Variants are
  generated automatically from the options. Toggle **In stock** to mark a product
  sold out. Turn on **Draft** to keep a product off the store while you work on
  it: it shows in the list with a **Draft** badge, and shoppers can't see or
  open it at all (`products.draft`, `supabase/migrations/20261227120000_product_drafts.sql`).
  **Publish** puts it on the store, once it has a price and a photo.
  Product videos aren't in the dashboard. They live in the code, listed in
  `src/lib/productVideos.ts` by product id (a handle can be changed, an id
  can't). Their files are in `src/assets/products/<handle>/`. The Manta Shell
  Jacket has one as its third slide: a stabilised push in to the back of the
  jacket and out again. It plays forward then back, so the loop has no join, and
  it has no sound and no controls. It downloads once the page has loaded and is
  ready by the time anyone swipes to it. Phones that won't play video by
  themselves (iPhone Low Power Mode) get the same loop as stills instead
  (`loop-frames.bin`), and the first tap switches to the real video
  (`src/components/LoopVideo.tsx`). To change a clip or add another, ask for the
  video file to be made into a loop and added there. The clip needs an MP4 with
  no audio track, a poster of its first frame, and the stills.
- **Orders** — every manual checkout shows up here with the customer's details
  and items.
- **Orders → NYE tickets → Free guest list** — a secret link
  (`knotsss.com/nye/?guest=<code>`) that lets whoever has it put their name down
  for free, up to 30 people (one place per phone number). The page shows
  nothing about a guest list without a valid code, and takes the code out of
  the address bar as soon as it opens. The code lives only in the database
  (`guest_list_links`, readable by dashboard users only); **Make a new link**
  replaces it and the old link stops working, while everyone already on the
  list stays. Guests are kept in `event_rsvps` as `nye-2026-guests`, don't use
  up any tickets, and appear in the NYE guest list marked free, with
  check-in and remove (which frees their place). The `nye-tickets` function
  checks the code and holds the limit
  (`supabase/migrations/20261229120000_nye_guest_list.sql`).
- **Settings** — switch between Manual and Shopify, and enter Shopify connection
  details (store domain, Storefront access token, API version) if/when you want
  to use Shopify.
- **Settings → Instagram feed** — where the About page's strip of @knots.raw
  posts comes from. Paste a Behold feed link: at behold.so, tap Connect and log
  in with Instagram (no Facebook account needed; the Instagram account must be
  Business or Creator), create a JSON feed and copy its link
  (`https://feeds.behold.so/…`). The `instagram-feed` function asks Behold for
  posts at most hourly (the free plan allows 1,200 requests a month and shows
  the latest 6) and serves visitors its cached copy. An Instagram API token from
  a Meta developer app works in the same box instead. Reels that use a song from
  Instagram's music library come through as stills: Instagram doesn't share
  those video files.

## Switching to Shopify later

In **Settings**, set product source to **Shopify** and fill in your store domain,
Storefront access token, and API version, then save. The storefront immediately
starts reading products from Shopify and checkout switches to Shopify's hosted
checkout. Switch back to **Manual** at any time.

## Notes

- The Supabase publishable (anon) key in `.env` is a public client key by design;
  data is protected by row level security, not by hiding the key.
- Manual checkout does not process payment — it records the order and tells the
  customer you'll reach out to arrange payment/shipping. Wire in a payment
  provider later if you need online payment.
