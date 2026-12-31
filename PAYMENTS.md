# Payments & shipping

Checkout now runs **entirely on knotsss.com**. Stripe's payment form is
embedded in our own checkout page — the shopper is never redirected to
stripe.com and never has to complete anything by email.

The flow:

1. Shopper fills in where it's going on our checkout page, without typing
   it all out: suggestions appear as they type the street (pick one and the
   suburb, state and postcode fill in), and every field is tagged for
   Safari/Chrome AutoFill, so a saved contact card fills it in one tap.
   Suggestions come from Photon (photon.komoot.io, free OpenStreetMap
   geocoding, no key; allowed in the CSP's `connect-src`). If it's ever down,
   typing the address still works.
2. We quote real shipping from Sydney (see below) for that address and show
   subtotal / shipping / total before they commit.
3. They pay inline in Stripe's embedded form, which opens with the shipping
   address already filled in (`create-checkout` puts it on a Stripe customer
   for the session), so it's just email and card, or Apple Pay / Link. Card
   details go straight to Stripe — they never touch our servers.
4. Stripe's signed webhook marks the order paid and decrements stock.

Prices, weights and the shipping charge are all recalculated server-side, so a
tampered browser can't change what it gets charged.

## What's live already

| Piece | Status |
|---|---|
| Weight + destination based shipping (`shipping-quote`) | deployed |
| `create-checkout` — embedded Stripe session, server-priced | deployed |
| `checkout-status` — confirms payment before we claim success | deployed |
| `stripe-webhook` — marks paid, decrements stock, mirrors refunds | deployed |
| `refund-order` — refund from the dashboard (admin only) | deployed |
| Shipping rate card + handling fee, editable in Settings | deployed |
| Order fulfilment: tracking, search, CSV export, refunds | deployed |

## What only you can do: connect Stripe

Until this is done, checkout falls back to the old "we'll contact you" order
form. Nothing else breaks.

1. Sign up at **https://stripe.com** and complete the business/bank details.
2. **Developers → API keys** — copy both:
   - **Publishable key** (`pk_live_…` / `pk_test_…`)
   - **Secret key** (`sk_live_…` / `sk_test_…`)
3. **Developers → Webhooks → Add endpoint**
   - URL: `https://yutmjcyqfxekooqplcqb.supabase.co/functions/v1/stripe-webhook`
   - Events: `checkout.session.completed`, `checkout.session.expired`,
     `charge.refunded`
   - Copy the **signing secret** (`whsec_…`).
4. In the Supabase dashboard → **Edge Functions → Secrets**, add all three:
   - `STRIPE_SECRET_KEY` = `sk_…`
   - `STRIPE_PUBLISHABLE_KEY` = `pk_…`
   - `STRIPE_WEBHOOK_SECRET` = `whsec_…`
5. Dashboard → **Settings → Online payments → On** → Save.

Test with card `4242 4242 4242 4242` (any future expiry/CVC) in test mode
first: the order should appear under Orders as **paid**, with the shipping
amount broken out, and stock should drop.

To match the site's look, set your brand colours under Stripe Dashboard →
**Settings → Branding** — that's what the embedded form uses.

## Shipping

Shipping is priced per parcel from **destination zone × total weight**, then
the **handling fee** is added on top.

- **Zones** follow Australia Post: Australia, New Zealand, Asia & Pacific,
  North America & Middle East, Rest of world.
- **Weight** is the sum of each product's *Shipping weight (g)* × quantity.
  Products without a weight use the *Default item weight* from Settings.
- **Handling fee** defaults to **$8.40** and is added once per order.
- Parcels heavier than the largest tier are billed as multiple parcels.
- Set *Free over ($)* to give free shipping above a subtotal.

### The rate card

Seeded with **indicative Australia Post rates ex-Sydney** — domestic Parcel
Post and International Standard (tracked). Every cell is editable in
**Settings → Rate card**, so correct them against
[auspost.com.au](https://auspost.com.au/business/shipping/compare-postage-options)
before going live, and whenever Australia Post reprices. No redeploy needed.

Worked example with the seeded rates, a 400 g cap:

| Destination | Carrier | + handling | Charged |
|---|---|---|---|
| Australia | $10.95 | $8.40 | **$19.35** |
| New Zealand | $16.85 | $8.40 | **$25.25** |
| Japan | $21.55 | $8.40 | **$29.95** |
| United States | $27.20 | $8.40 | **$35.60** |
| United Kingdom | $30.75 | $8.40 | **$39.15** |

**Set a weight on every product** (Products → edit → Shipping weight). Until
you do, everything quotes at the 400 g default, which will undercharge on
heavier items like jackets and jeans.

If you'd rather pull live rates straight from Australia Post instead of a rate
card, that needs an AusPost developer API key — the quote function is written
so only its price lookup would need swapping.

## NYE tickets (knotsss.com/nye)

An unlisted page selling entry to the New Year's Eve rooftop party (175
Cathedral St, Woolloomooloo, 6pm–1am): nothing links to it, search engines are
told not to list it, and its only link goes back to the countdown.

Four releases, sold in order: **first release $10 (sold out)**, **second
release $20 (50 tickets)**, **third release $40 (25)**, then **fourth release
$90 (41)** — each opens once the one before sells out. The $10 first release has no tickets (size 0 in the
function), so it always shows as sold out and can't be bought. An order that
crosses over is split (3 tickets with one $40 left = 1 × $40 + 2 × $90), and
the buyer sees the exact split before paying.

Orders keep the id of the release they were bought in, so ids stay put when
names change: `first` is the $20 release, `second` the $40 one and `third` the
$90 one. Until 13
Dec the releases were $15, $20 and $30 (none sold); until 29 Dec, first $20
(34 tickets, then 50), second $30 (33) and final $40 (33). The 26 tickets sold
before 29 Dec were all $20, so the dashboard now lists them as second release;
their tickets on buyers' phones no longer name a release (they said "First
release"). The $20 release sold out on 30 Dec, and the third release went
from $30 to $40 the same day; the 5 tickets sold at $30 keep that price (each
order stores what it was sold at). On 31 Dec the third release went from 66
tickets to 25 (the 5 at $30 among them) and its other 41 became the fourth
release at $90. Places already held for people paying at that moment were kept,
so the third release can end a little over 25.

**Secret ticket links** (from 31 Dec, when the $20 and $40 releases were
marked sold out): links the owner sends, `knotsss.com/nye/?access=<code>`, that sell
tickets at an earlier release's price to whoever has one: **$40 third-release
tickets (3)** and **$20 second-release tickets (5)**. With a link, the page
shows just that link's release while it has tickets; after that, the same as
everyone else. Their tickets come out of the fourth release's places, so the
event's total doesn't change, and orders keep the ids `link-40` and `link-20`.
Like the guest list's link, each code is made at random by the database
(`guest_list_links`, events `nye-2026-link-40` and `nye-2026-link-20`, where
`max_guests` is how many tickets the link sells), never in the code or this
repo. The page takes it out of the address bar straight away. The NYE panel
shows each link (copy button), how many it has sold, and can swap its code for
a new one, which stops the old link. A wrong code just gets the normal page.
The page never shows — or is even sent — how many tickets there are or how
many are left: just each release's price and whether it's on sale, still to
come, or sold out. Buyers can take as many as they like in one order (up to
every ticket there is); sales close at midnight. Releases,
prices and sizes live at the top of `supabase/functions/nye-tickets/index.ts`
(the dashboard's copy of the sizes is in `NyeTicketsPanel.tsx`); the wording
on the page in `src/lib/nye.ts`.

- Buyers pay inside the page with the same embedded Stripe form as the store —
  card, Apple Pay or Google Pay, no address, no shipping.
- **Apple Pay / Google Pay** show in the payment form only on a domain
  registered with Stripe. `nye-tickets` registers knotsss.com (and www) itself
  the first time it runs — Stripe then handles Apple's verification — and
  the dashboard's NYE panel says when Apple Pay is ready. Apple Pay must also
  be switched on in Stripe → Settings → Payment methods (it is by default).
- Places are held while someone pays (30 minutes, or until they close the
  form), so two people can never buy the last ticket.
- Each ticket is an order (marked as a ticket), so buyers land in Contacts and
  refunds work as usual, but tickets stay out of the store's order list and the
  "to ship" badge. **Orders → NYE tickets** shows sales, the guest list (CSV
  export) and a check-in button for the door.
- The store's `stripe-webhook` ignores ticket payments; `nye-tickets` asks
  Stripe directly and records them. If Resend is set up, the buyer also gets a
  ticket email.
- **Discount code `NaughtySoldier`: 15% off** every ticket in the order ($20 →
  $17, $40 → $34, $90 → $76.50). Buyers type it into Stripe's payment form
  (the "Add code" link; any capitals work). It's a promotion code in Stripe
  (Product catalogue → Coupons → "NaughtySoldier · 15% off"), with no limit on
  uses, and stops working when sales close at midnight on NYE. An order paid
  with a code keeps it in its notes and records what was really paid; the NYE
  panel shows how many tickets each code sold and how much it took off, and the
  guest list and its CSV show the code on each order. More codes can be made
  the same way in Stripe; add them to `NYE_CODES` in `src/lib/nye.ts` so the
  dashboard lists them before they're used.

**Marking releases sold out by hand:** `public/nye/controls.json` lists
releases to switch off by id (`"sold_out": ["second"]` stops the $40 third
release, and the $90 one goes on sale; `"link-40"` or `"link-20"` stops a
secret link), or `"all_sold_out": true` for everything, the links included.
Since 31 Dec the first three releases are listed, so the public can only buy the
$90 fourth release; the $40 and $20 tickets are sold only through the secret links. A switched-off release shows as sold out and can't be bought,
however many are left, and the next one goes on sale. Push the change to the
live branch and it applies within about a minute (the function re-reads it
every 15 seconds; if the site can't be reached it keeps the last switches it
saw). The switches can only stop sales — prices and sizes stay in the
function — so the file can never make a ticket cheaper. The dashboard's NYE
panel shows what's switched off.

**Switching it on:** deploy the `nye-tickets` function once. The dashboard
walks you through it (Orders → NYE tickets → Copy code → paste into Supabase →
Deploy), or with the CLI: `supabase functions deploy nye-tickets`. It uses the
Stripe keys already set for the store.

**The flyer** is an animated image, `src/assets/nye/flyer.webp`, so it loops
forever exactly like a GIF: no autoplay rules, never paused by Low Power Mode
or switching apps, never a play button. `flyer-poster.jpg` shows while it
loads. To swap the flyer, make a new animated WebP from the video (810×1080,
24 fps, e.g. `ffmpeg -i flyer.mp4 -an -vf "fps=24,scale=810:1080" -c:v
libwebp_anim -loop 0 -quality 82 flyer.webp`), replace those two files and
`public/nye/og.png`, the link preview.

**The rooftop clip** under the tickets is `src/assets/nye/rooftop.mp4` (silent,
720 px wide, 30 fps, ~750 KB), downloaded into memory as soon as the page has
loaded so it plays the moment anyone scrolls to it; the store's loading spinner
(`src/assets/loading-spinner.gif`, turned bone) shows over the dimmed
`rooftop-poster.jpg` until it's ready. Phones that won't play video by
themselves (iPhone Low Power Mode, some in-app browsers) get the same clip as
30 fps stills drawn on a canvas by the clock (`rooftop-frames.bin`: WebP stills
back to back), so it always runs at true speed (an animated image would play in
slow motion on a throttled phone); the first tap anywhere on the page switches
them to the real video. To swap the clip, replace all three: e.g.
`ffmpeg -i clip.mov -an -vf "fps=30,scale=720:-2" -c:v libx264 -crf 28 -preset
veryslow -movflags +faststart rooftop.mp4`; for the stills,
`ffmpeg -i rooftop.mp4 -vf "fps=30,scale=540:-2" -c:v libwebp -quality 72 f%04d.webp`
then `cat f*.webp > rooftop-frames.bin`. Playing a clip from memory needs
`media-src 'self' blob:` in the CSP in `index.html`.

## Knots 3rd Space (knotsss.com/knots-3rd-space)

A public, searchable page for the week at 83 Oxford St, Sydney (18–24 Dec
2026): one card per day, each with its flyer, its name from the schedule
(Paint & Sip Art Exhibition, BLEKO Takeover, Local Brands Market) and its
sessions with times. 21–24 Dec are to be announced, pointing people to
@knots.raw to bring their own event. It opens past the countdown, like the
NYE page, and has its own HTML (title, description, link preview
`public/knots-3rd-space/og.png`).

- **The look is the poster's:** its logo and the address-and-dates line under it
  (`src/components/K3sLogo.tsx`, traced from the poster into vector shapes, so
  they're sharp at any size; the address opens Google Maps) and its paper
  — the soft lighting is `src/assets/k3s/paper.webp` (5 KB), and the grain,
  dust and fibres are drawn by the browser at the screen's own resolution
  (`src/lib/paperGrain.ts`, in a worker), fixed behind the page.
- **What's on** lives in `src/lib/k3s.ts` (`DAYS`): day names, sessions,
  times (shown as "Day · 12pm–6pm"; without one the page just says Day /
  Sunset / Night), entry and flyers (`flyer: null` leaves the card without
  one; drop the image in `src/assets/k3s/` and import it).
- **Art exhibition tickets (Fri 18th)** are bought on the page, in Stripe's
  form (Apple Pay included): $10 each, and one day ticket covers both
  sessions: live art, live music and the art exhibition (12pm–5pm), then the
  paint & sip (5pm–8pm). The card says so under the day's name, and the two
  sessions are tagged "$10 day ticket" and "Same $10 ticket" (they're
  `entry: "ticket"` with a `tag`, and the day has `tickets: "art"`). Up to 10
  in one go, 200 in all (never shown), and sales close at 8pm on the 18th when
  the paint & sip ends. Stripe asks for a name and email; the buyer sees "You're in" with their
  ref, kept on their phone, to show at the door.
- **The BLEKO Takeover night (Sat 19th) is free with an RSVP until 4pm that
  day; after that it's $15 tickets.** The RSVP button opens a
  short form (name, phone number, Instagram optional); the `k3s-tickets`
  function checks it and adds the person to `event_rsvps` (one RSVP per number,
  tidied to +61… the same way as Contacts, so 0412 345 678 and +61 412 345 678
  are one person; doing it again updates their details and keeps their ref). There's no limit on the
  list (there was one of 200 until 14 Dec); it closes at **4pm on the 19th**
  (until then the card says "RSVP by 4pm on Sat 19 Dec to get in free."), or
  earlier by hand (`"bleko"` in controls.json), and the page never says how
  many are on it. The
  person sees "You're on the list" with their ref, kept on their phone.
  From 4pm the button says **Guest list full**, the tag "$15 entry", and under
  it **Get tickets · $15** opens Stripe's form, like the art exhibition's: no
  limit, up to 10 in one go, on sale until 2am when the night ends (product
  `bleko-tickets`; the function refuses them before 4pm). Buyers get their
  tickets on the page, kept on their phone, to show at the door; anyone already
  on the list still gets in free with their RSVP.
  (It was $10 tickets until 10 Dec; none were bought.) The direct link to share
  is **knotsss.com/bleko**: the same page, opened on the BLEKO card with its
  RSVP button on screen, and its own link preview ("BLEKO Takeover · RSVP");
  knotsss.com/knots-3rd-space#bleko does the same. The dashboard's BLEKO
  section has it to copy.
- **The atlantisonajetski listening party (Fri 18th, 8pm–late) is its own
  session, free with an RSVP**, like the BLEKO night: its own list
  (`"atlantis"`), open until 2am. It isn't part of the day's $10 ticket (that
  covers 12pm–8pm, product `art`); the card says so.
- **Unpopular Opinions Night (Sun 20th, 6pm–12am):** $9 tickets on the page
  (product `opinions`, no limit, up to 10 per order) until 6pm when it starts;
  after that the card says $15 at the door. Its **Be a presenter** form takes
  a name, number, Instagram, topic and whether they'll have a slideshow (there's
  a projector), into `presenter_applications` (one per number; applying again
  updates it), until 6pm on the night (`"opinions-presenters"` closes it early).
  Its short link is **knotsss.com/opinions**: the same page, opened on the
  night itself (it lights up), with its own link preview;
  knotsss.com/knots-3rd-space#opinions does the same. The dashboard's
  Unpopular Opinions section has it to copy.
- **Brand stalls** at the Local Brands Market on the 20th are paid for in
  Stripe's form on the page (Apple Pay included): $75 each, 10 in all, one per
  booking; Stripe asks for the brand name, its Instagram and a phone number.
  Bookings close at midnight before the market. Everything else is free to
  get into.
  Prices, sizes and closing times are at the top of
  `supabase/functions/k3s-tickets/index.ts` (the dashboard's copy of the sizes
  is in `K3sPanel.tsx`).
- **Orders → Knots 3rd Space** in the dashboard: the art exhibition's ticket
  holders (sold out of 200, money taken, how many are in, each buyer with how
  many tickets, their ref and email, search, check-in at the door — the order
  is marked fulfilled, as for NYE — and **Download list** for a CSV); the BLEKO
  guest list (how many have RSVP'd, tap-to-call numbers, search by name or number,
  check-in at the door, taking a name off, and **Download list** for a CSV of
  everyone); the BLEKO ticket holders from 4pm (the same as the art
  exhibition's, with no cap, and their own CSV); and the booked brands (name, Instagram, contact, email, phone,
  money taken) with their own CSV. The RSVP list is its own table, only
  readable by dashboard users, and isn't added to Contacts.
- **Switching things off by hand:** `public/knots-3rd-space/controls.json` —
  put `"art"` (stops ticket sales; they show as sold out), `"bleko"` (stops new
  RSVPs; the list shows as full), `"bleko-tickets"` (stops BLEKO ticket sales)
  and/or `"stall"` in `sold_out`, or set
  `all_sold_out`, and push to the live branch. Like NYE's, these switches can
  only stop things.
