// Knots 3rd Space (83 Oxford St, Sydney, 18–24 Dec 2026), on
// knotsss.com/knots-3rd-space:
//   • day tickets for the Paint & Sip Art Exhibition (18 Dec): $10, and one ticket
//     covers both sessions, live art, live music and the art exhibition (12pm–5pm)
//     and the paint & sip (5pm–8pm),
//   • stalls at the Local Brands Market (20 Dec), for brands to book and pay for,
//   • the BLEKO Takeover (night of 19 Dec): free for anyone who puts their name and
//     number down by 4pm that day (the dashboard keeps the list, table
//     event_rsvps); after that the page says the guest list is full, and sells
//     $15 tickets until the night ends, and
//   • tickets for Unpopular Opinions Night (night of 20 Dec): $9 online until it
//     starts at 6pm; after that it's $15 at the door (not through the site); and
//     applications to present at it ("Be a presenter", table presenter_applications).
// The atlantisonajetski listening party (18 Dec, 8pm–late) is free with an RSVP too
// (open until 2am; the paint & sip and art exhibition before it need the ticket).
// Everything else that week is free and open, so there's nothing to sell for it.
// (The BLEKO night was sold as $10 tickets until it went free on 10 Dec; none were bought.)
//
// Self-contained (no ../_shared imports), like nye-tickets, so it can be pasted
// straight into the Supabase dashboard's function editor as well as deployed.
//
// Each purchase is an order whose items have kind "ticket" (stalls too: there's
// nothing to ship, so the store's order list and to-ship badge leave them out)
// and an `event` saying which it is. The store's stripe-webhook ignores these
// Checkout sessions (they carry `ticket_order_id`, not `order_id`); a payment is
// marked paid here, after asking Stripe — when the buyer's page confirms it, or,
// for someone who paid and closed the tab straight away, the next time anyone
// loads the page after their hold runs out.
//
// The browser only ever says what it wants and how many. Prices, limits and
// every count are decided here, and stay here: the page is only told what's on
// sale and at what price, never how many are left.
//
// The owner can also mark stalls sold out, or the RSVP list full, by hand:
// https://knotsss.com/knots-3rd-space/controls.json (in the repo at
// public/knots-3rd-space/controls.json). Those switches can only stop things.

import Stripe from "npm:stripe@17";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const CURRENCY = "aud";
const VENUE = "Knots 3rd Space, 83 Oxford St, Sydney";

/** What's for sale. Prices in AUD; capacities are never shown to anyone. */
const PRODUCTS = {
  art: {
    id: "art",
    event: "k3s-2026-art",
    /** On Stripe's form and the buyer's receipt. */
    item: "Paint & Sip Art Exhibition — day ticket",
    details: `${VENUE} · Fri 18 Dec 2026, 12pm–8pm · one ticket covers both: live art, live music & the art exhibition (12pm–5pm) and the paint & sip (5pm–8pm)`,
    price: 10,
    capacity: 200,
    /** Up to 10 at once, for a group. */
    maxPerOrder: 10,
    salesStart: null,
    onSaleFrom: null,
    /** Sales close when the day's two sessions are over (12pm–5pm, then the paint & sip 5pm–8pm). */
    salesEnd: "2026-12-18T20:00:00+11:00",
    /** Card statements read "KNOTS* ART EXHIBITION". */
    descriptor: "ART EXHIBITION",
    /** The order's note, and (with how many) the payment's description. */
    label: "Art exhibition day ticket",
    doorPrice: null,
    stall: false,
  },
  "bleko-tickets": {
    id: "bleko-tickets",
    event: "k3s-2026-bleko-tickets",
    /** On Stripe's form and the buyer's receipt. */
    item: "BLEKO Takeover — entry",
    details: `${VENUE} · Sat 19 Dec 2026, 8pm–2am`,
    price: 15,
    /** No limit. */
    capacity: null,
    /** Up to 10 at once, for a group. */
    maxPerOrder: 10,
    /** On sale once the free RSVPs close (4pm on the day), until the night ends. */
    salesStart: "2026-12-19T16:00:00+11:00",
    onSaleFrom: "4pm on Sat 19 Dec",
    salesEnd: "2026-12-20T02:00:00+11:00",
    /** Card statements read "KNOTS* BLEKO TAKEOVER". */
    descriptor: "BLEKO TAKEOVER",
    label: "BLEKO Takeover ticket",
    doorPrice: null,
    stall: false,
  },
  stall: {
    id: "stall",
    event: "k3s-2026-stall",
    /** On Stripe's form and the buyer's receipt. */
    item: "Brand stall — Local Brands Market",
    details: `${VENUE} · Sun 20 Dec 2026, 12pm–4pm`,
    price: 75,
    capacity: 10,
    /** One stall per booking: a brand wanting two books twice. */
    maxPerOrder: 1,
    salesStart: null,
    onSaleFrom: null,
    /** Bookings close the midnight before the market. */
    salesEnd: "2026-12-20T00:00:00+11:00",
    /** Card statements read "KNOTS* POPUP STALL". */
    descriptor: "POPUP STALL",
    label: "Pop-up stall",
    doorPrice: null,
    stall: true,
  },
  opinions: {
    id: "opinions",
    event: "k3s-2026-opinions",
    /** On Stripe's form and the buyer's receipt. */
    item: "Unpopular Opinions Night — entry",
    details: `${VENUE} · Sun 20 Dec 2026, 6pm–12am · hosted by Daniel Ngabz`,
    price: 9,
    /** No limit. */
    capacity: null,
    /** Up to 10 at once, for a group. */
    maxPerOrder: 10,
    salesStart: null,
    onSaleFrom: null,
    /** $9 online until the night starts at 6pm; after that it's $15 at the door. */
    salesEnd: "2026-12-20T18:00:00+11:00",
    /** Card statements read "KNOTS* OPINIONS NIGHT" (the whole line can be 22 characters at most). */
    descriptor: "OPINIONS NIGHT",
    label: "Unpopular Opinions Night ticket",
    /** What it costs at the door once online sales close (said to anyone who tries to buy after). */
    doorPrice: 15,
    stall: false,
  },
} as const;
type ProductId = keyof typeof PRODUCTS;
type Product = (typeof PRODUCTS)[ProductId];
const productOf = (id: unknown): Product | null =>
  typeof id === "string" && id in PRODUCTS ? PRODUCTS[id as ProductId] : null;

/** Free entry with an RSVP. How big a list is, and how full, is never shown to anyone. */
const RSVPS = {
  bleko: {
    id: "bleko",
    event: "k3s-2026-bleko",
    /** Where the list stops, or null for no limit: none since 14 Dec (it was 200). It can still be closed by hand. */
    capacity: null as number | null,
    /** RSVPs close at 4pm on the day: then the guest list shows as full, and BLEKO tickets go on sale. */
    closes: "2026-12-19T16:00:00+11:00",
    /** What a late RSVP is told. */
    closedMessage: "The guest list is full.",
  },
  atlantis: {
    id: "atlantis",
    /** The atlantisonajetski listening party, Fri 18 Dec from 8pm (free, its own thing; the art exhibition before it isn't). */
    event: "k3s-2026-atlantis",
    capacity: null as number | null,
    /** It runs 8pm–late: RSVPs open until 2am. */
    closes: "2026-12-19T02:00:00+11:00",
    closedMessage: "RSVPs have closed.",
  },
} as const;
type RsvpId = keyof typeof RSVPS;

/** Calls for presenters: people apply on the page; the dashboard lists them (table presenter_applications). */
const CALLS = {
  opinions: {
    id: "opinions",
    event: "k3s-2026-opinions",
    /** Applications close when the night starts. */
    closes: "2026-12-20T18:00:00+11:00",
  },
} as const;
type CallId = keyof typeof CALLS;
type Call = (typeof CALLS)[CallId];
const callOf = (id: unknown): Call | null => (typeof id === "string" && id in CALLS ? CALLS[id as CallId] : null);
type Rsvp = (typeof RSVPS)[RsvpId];
const rsvpOf = (id: unknown): Rsvp | null => (typeof id === "string" && id in RSVPS ? RSVPS[id as RsvpId] : null);

/**
 * Lets the page and dashboard tell this version from later ones. 2: BLEKO went from tickets to
 * RSVPs. 3: tickets for the art exhibition. 4: BLEKO RSVPs close at 4pm on the day, then $15 tickets.
 * 5: $9 tickets for Unpopular Opinions Night, applications to present at it, and an RSVP list for
 * the atlantisonajetski listening party.
 */
const VERSION = 5;

/** The owner's sold-out switches, published with the site. */
const CONTROLS_URL = "https://knotsss.com/knots-3rd-space/controls.json";
const CONTROLS_TTL = 15_000;

// Places are held for whoever is paying until their Checkout session expires.
// 31 minutes is the shortest Stripe allows (30), plus slack for clocks.
const SESSION_MINUTES = 31;
const HOLD_MS = (SESSION_MINUTES + 2) * 60_000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** First 8 characters of the uuid, e.g. "KN-3F9A12C4" — the same as store orders. */
function ref(id: string) {
  return `KN-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

interface Item {
  quantity?: number;
  brand?: string;
  instagram?: string;
}

interface Order {
  id: string;
  items: Item[];
  status: string;
  created_at: string;
  payment_id: string | null;
}

const quantityOf = (orders: Order[]) =>
  orders.reduce((n, o) => n + o.items.reduce((m, it) => m + (Number(it.quantity) || 0), 0), 0);
const isSold = (o: Order) => o.status === "paid" || o.status === "fulfilled";
const isFreshHold = (o: Order, now: number) => o.status === "pending" && now - Date.parse(o.created_at) < HOLD_MS;

let controls: { at: number; off: Set<string> } | null = null;

/**
 * What the owner has switched off. Read from the site at most every 15
 * seconds; if it can't be reached, the last switches seen still apply.
 */
async function switchedOff(now = Date.now()): Promise<Set<string>> {
  if (controls && now >= controls.at && now - controls.at < CONTROLS_TTL) return controls.off;
  try {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 3000);
    const res = await fetch(`${CONTROLS_URL}?t=${Math.floor(now / CONTROLS_TTL)}`, {
      signal: timeout.signal,
      headers: { "Cache-Control": "no-cache" },
    });
    clearTimeout(timer);
    let off = new Set<string>();
    if (res.ok) {
      const raw = (await res.json()) as { sold_out?: unknown; all_sold_out?: unknown };
      const ids = [...Object.keys(PRODUCTS), ...Object.keys(RSVPS), ...Object.keys(CALLS).map((k) => `${k}-presenters`)];
      if (raw?.all_sold_out === true) off = new Set(ids);
      else if (Array.isArray(raw?.sold_out)) off = new Set(raw.sold_out.filter((x): x is string => ids.includes(x as string)));
    } else if (res.status !== 404) {
      throw new Error(`controls: HTTP ${res.status}`);
    }
    controls = { at: now, off };
    return off;
  } catch (err) {
    console.error("could not read the sold-out switches:", err);
    return controls?.off ?? new Set();
  }
}

async function ordersFor(db: SupabaseClient, p: Product): Promise<Order[]> {
  const { data, error } = await db
    .from("orders")
    .select("id,items,status,created_at,payment_id")
    // As a JSON string: supabase-js would turn an array into a Postgres array literal.
    .contains("items", JSON.stringify([{ event: p.event }]))
    .in("status", ["pending", "paid", "fulfilled"]);
  if (error) throw error;
  return (data ?? []) as Order[];
}

/** A brand's handle however it was typed ("@x", "x", or a link) → "@x". */
function instagramHandle(raw: string | null | undefined) {
  const h = String(raw ?? "")
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^@+/, "")
    .replace(/\s+/g, "");
  return h ? `@${h.slice(0, 40)}` : "";
}

/** The brand details a stall booking entered in Stripe's form. */
function stallDetails(session: Stripe.Checkout.Session) {
  const field = (key: string) => session.custom_fields?.find((f) => f.key === key)?.text?.value ?? "";
  return { brand: field("brand").trim().slice(0, 80), instagram: instagramHandle(field("instagram")) };
}

/** Records a completed payment against its order. Returns true only for the call that did it. */
async function markPaid(db: SupabaseClient, p: Product, orderId: string, session: Stripe.Checkout.Session) {
  const update: Record<string, unknown> = {
    status: "paid",
    paid_at: new Date().toISOString(),
    payment_id: String(session.payment_intent ?? session.id),
    customer_name: session.customer_details?.name || (p.stall ? "Stall holder" : "Ticket holder"),
    customer_email: session.customer_details?.email || "(not provided)",
    customer_phone: session.customer_details?.phone ?? null,
    subtotal: (session.amount_subtotal ?? 0) / 100,
    total: (session.amount_total ?? 0) / 100,
  };
  if (p.stall) {
    const { brand, instagram } = stallDetails(session);
    const { data: row } = await db.from("orders").select("items").eq("id", orderId).maybeSingle();
    update.items = ((row?.items ?? []) as Item[]).map((it) => ({ ...it, brand, instagram }));
    update.notes = [p.label, brand && `Brand: ${brand}`, instagram && `Instagram: ${instagram}`].filter(Boolean).join(" · ");
  }
  const { data } = await db
    .from("orders")
    .update(update)
    .eq("id", orderId)
    .in("status", ["pending", "cancelled"])
    .select("id")
    .maybeSingle();
  return Boolean(data);
}

/**
 * Holds past their Checkout session: ask Stripe how each ended. A paid one is
 * recorded as paid; anything else frees its places.
 */
async function settleStaleHolds(db: SupabaseClient, stripe: Stripe, p: Product, orders: Order[], now: number) {
  const stale = orders.filter((o) => o.status === "pending" && !isFreshHold(o, now)).slice(0, 5);
  for (const o of stale) {
    try {
      if (!o.payment_id?.startsWith("cs_")) {
        // The payment never got as far as Stripe.
        await db.from("orders").update({ status: "cancelled" }).eq("id", o.id).eq("status", "pending");
        o.status = "cancelled";
        continue;
      }
      const session = await stripe.checkout.sessions.retrieve(o.payment_id);
      if (session.status === "complete" && session.payment_status !== "unpaid") {
        await markPaid(db, p, o.id, session);
        o.status = "paid";
      } else if (session.status === "expired") {
        await db.from("orders").update({ status: "cancelled" }).eq("id", o.id).eq("status", "pending");
        o.status = "cancelled";
      }
    } catch (err) {
      console.error("could not settle hold", o.id, err);
    }
  }
}

/**
 * Someone's name as typed, tidied: single spaces, at most 80 characters, and it
 * has to have a letter in it.
 */
function personName(raw: unknown) {
  const name = String(raw ?? "")
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  // By character, not UTF-16 unit, so an emoji is never cut in half.
  const short = Array.from(name).slice(0, 80).join("").trim();
  return /\p{L}/u.test(short) ? short : "";
}

/**
 * A phone number in international form (+61412345678), or "" if it isn't one.
 * Tidied the same way as everywhere else on the site (phoneKey in
 * src/lib/contacts.ts, public.contact_phone_key), so 0412 345 678, 412345678
 * and +61 0412 345 678 are all the same person.
 */
function phoneNumber(raw: unknown) {
  let d = String(raw ?? "").replace(/[^0-9+]/g, "");
  if (!d) return "";
  d = d[0] + d.slice(1).replace(/\+/g, "");
  if (!/[0-9]{6,}/.test(d)) return "";
  let k: string;
  if (d.startsWith("+")) k = d;
  else if (d.startsWith("00")) k = "+" + d.slice(2);
  else if (/^0[2-478][0-9]{8}$/.test(d)) k = "+61" + d.slice(1);
  else if (/^4[0-9]{8}$/.test(d)) k = "+61" + d;
  else k = "+" + d;
  // "+61 0412 345 678": the trunk 0 doesn't belong after the country code.
  if (/^\+610[0-9]{9}$/.test(k)) k = "+61" + k.slice(4);
  // A real number: 8–15 digits, and an Australian one has 9 after the +61.
  if (!/^\+[1-9][0-9]{7,14}$/.test(k) || (k.startsWith("+61") && !/^\+61[0-9]{9}$/.test(k))) return "";
  return k;
}

/** An Instagram handle however it was typed ("@x", "x", or a link) → "@x", or null. */
function rsvpInstagram(raw: unknown) {
  const h = String(raw ?? "")
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/[^A-Za-z0-9._]/g, "")
    .slice(0, 30);
  return h ? `@${h}` : null;
}

/** What someone wants to talk about, tidied: single spaces, 1–500 characters. */
function topicText(raw: unknown) {
  const t = String(raw ?? "")
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(t).slice(0, 500).join("").trim();
}

interface RsvpRow {
  id: string;
  name: string;
  phone: string;
  instagram: string | null;
  created_at: string;
}

const rsvpOut = (r: Rsvp, row: RsvpRow) => ({
  event: r.id,
  ref: ref(row.id),
  name: row.name,
  phone: row.phone,
  instagram: row.instagram ?? "",
});

/** How many are on a list (counting only those who put their name down by `upTo`, if given). */
async function rsvpCount(db: SupabaseClient, r: Rsvp, upTo?: string) {
  let q = db.from("event_rsvps").select("id", { count: "exact", head: true }).eq("event", r.event);
  if (upTo) q = q.lte("created_at", upTo);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

/** Whether a list with a limit has reached it. A list without one is never full on its own. */
const isFull = async (db: SupabaseClient, r: Rsvp) => r.capacity !== null && (await rsvpCount(db, r)) >= r.capacity;

type RsvpStatus = "open" | "full" | "closed";

async function rsvpStatus(db: SupabaseClient, r: Rsvp, off: Set<string>, now: number): Promise<RsvpStatus> {
  if (now >= Date.parse(r.closes)) return "closed";
  if (off.has(r.id) || (await isFull(db, r))) return "full";
  return "open";
}

/**
 * Puts someone on a list. One RSVP per phone number: doing it again updates the name
 * and Instagram and keeps the same ref. On a list with a limit, the new name
 * is written first and checked after, against everyone who RSVP'd up to then,
 * so two people can never both take the last place.
 */
async function addRsvp(db: SupabaseClient, r: Rsvp, person: { name: string; phone: string; instagram: string | null }, off: Set<string>) {
  const existing = async () => {
    const { data, error } = await db
      .from("event_rsvps")
      .select("id,name,phone,instagram,created_at")
      .eq("event", r.event)
      .eq("phone", person.phone)
      .maybeSingle();
    if (error) throw error;
    return data as RsvpRow | null;
  };

  const already = async (row: RsvpRow) => {
    const { data } = await db
      .from("event_rsvps")
      .update({ name: person.name, instagram: person.instagram ?? row.instagram })
      .eq("id", row.id)
      .select("id,name,phone,instagram,created_at")
      .maybeSingle();
    return { status: "already", row: (data as RsvpRow | null) ?? row } as const;
  };

  const found = await existing();
  if (found) return already(found);
  if (off.has(r.id) || (await isFull(db, r))) return { error: "The guest list is full." } as const;

  const { data: row, error } = await db
    .from("event_rsvps")
    .insert({ event: r.event, ...person })
    .select("id,name,phone,instagram,created_at")
    .single();
  if (error) {
    // The same number, a moment ago (a double tap, two tabs).
    if (error.code === "23505") {
      const again = await existing();
      if (again) return already(again);
    }
    throw error;
  }
  const mine = row as RsvpRow;
  if (r.capacity !== null && (await rsvpCount(db, r, mine.created_at)) > r.capacity) {
    await db.from("event_rsvps").delete().eq("id", mine.id);
    return { error: "The guest list is full." } as const;
  }
  return { status: "confirmed", row: mine } as const;
}

/** "soon": not on sale yet (BLEKO tickets, before the guest list closes). */
type Status = "on-sale" | "sold-out" | "closed" | "soon";

/** Whether something can be bought right now. Never how many are left. */
function statusOf(p: Product, live: Order[], off: Set<string>, now: number): Status {
  if (now >= Date.parse(p.salesEnd)) return "closed";
  if (p.salesStart && now < Date.parse(p.salesStart)) return "soon";
  // An unsettled hold still counts: better a place waits than gets sold twice.
  if (off.has(p.id) || (p.capacity !== null && quantityOf(live) >= p.capacity)) return "sold-out";
  return "on-sale";
}

/**
 * Holds `quantity` places and returns the hold, or why it couldn't. The hold is
 * written first and checked after, against everything sold or held before it —
 * so two people can never both get the last place. Losing that race just means
 * trying again against the new numbers.
 */
async function hold(db: SupabaseClient, stripe: Stripe, p: Product, quantity: number, now: number, off: Set<string>) {
  const noun = p.stall ? "stalls" : "tickets";
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await ordersFor(db, p);
    await settleStaleHolds(db, stripe, p, before, now);
    const used = quantityOf(before.filter((o) => o.status !== "cancelled"));
    const left = off.has(p.id) ? 0 : p.capacity === null ? Number.POSITIVE_INFINITY : Math.max(0, p.capacity - used);
    if (quantity > left) {
      // Never say how many are left.
      return { error: left === 0 ? (p.stall ? "All the stalls are booked." : "Sold out.") : `There aren't that many ${noun} left — try fewer.` } as const;
    }

    const total = p.price * quantity;
    const { data: order, error } = await db
      .from("orders")
      .insert({
        items: [
          {
            kind: "ticket",
            event: p.event,
            product: p.id,
            title: p.item,
            variantTitle: "",
            price: String(p.price),
            quantity,
          },
        ],
        subtotal: total,
        shipping_cost: 0,
        total,
        currency: CURRENCY.toUpperCase(),
        customer_name: "(pending payment)",
        customer_email: "(pending payment)",
        notes: p.label,
        status: "pending",
        payment_provider: "stripe",
      })
      .select("id,created_at")
      .single();
    if (error) throw error;

    const mine = { at: Date.parse(order.created_at), id: order.id as string };
    const ahead = (await ordersFor(db, p)).filter((o) => {
      if (o.id === mine.id) return false;
      if (isSold(o)) return true;
      const at = Date.parse(o.created_at);
      return o.status === "pending" && (at < mine.at || (at === mine.at && o.id < mine.id));
    });
    if (p.capacity === null || quantityOf(ahead) + quantity <= p.capacity) return { order: order as { id: string }, total } as const;
    await db.from("orders").update({ status: "cancelled" }).eq("id", order.id);
  }
  return { error: `${p.stall ? "Stalls" : "Tickets"} are going fast — please try again.` } as const;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    const publishableKey = Deno.env.get("STRIPE_PUBLISHABLE_KEY");
    if (!stripeKey || !publishableKey) return json({ error: "Payments are not configured yet." }, 503);
    const stripe = new Stripe(stripeKey, {
      apiVersion: "2025-02-24.acacia",
      httpClient: Stripe.createFetchHttpClient(),
    });
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      product?: string;
      quantity?: number;
      return_url?: string;
      session_id?: string;
      event?: string;
      name?: string;
      phone?: string;
      instagram?: string;
      /** Presenter applications: what they'd talk about, and whether they'll have a slideshow. */
      topic?: string;
      slideshow?: boolean;
      /** A field people never see; only bots fill it in. */
      extra?: string;
    };
    const now = Date.now();

    if (!body.action || body.action === "availability") {
      const off = await switchedOff(now);
      const products: Record<string, { price: number; status: Status; max_per_order: number }> = {};
      for (const p of Object.values(PRODUCTS)) {
        const orders = await ordersFor(db, p);
        await settleStaleHolds(db, stripe, p, orders, now);
        products[p.id] = {
          price: p.price,
          status: statusOf(p, orders.filter((o) => o.status !== "cancelled"), off, now),
          max_per_order: p.maxPerOrder,
        };
      }
      const rsvp: Record<string, { status: RsvpStatus }> = {};
      for (const r of Object.values(RSVPS)) rsvp[r.id] = { status: await rsvpStatus(db, r, off, now) };
      const apply: Record<string, { status: "open" | "closed" }> = {};
      for (const c of Object.values(CALLS)) apply[c.id] = { status: now >= Date.parse(c.closes) || off.has(`${c.id}-presenters`) ? "closed" : "open" };
      return json({ version: VERSION, currency: CURRENCY.toUpperCase(), products, rsvp, apply });
    }

    if (body.action === "rsvp") {
      const r = rsvpOf(body.event);
      if (!r) return json({ error: "Choose an event." }, 400);
      // After 4pm on the day the page shows the guest list as full, and sells tickets.
      if (now >= Date.parse(r.closes)) return json({ error: r.closedMessage }, 410);
      const name = personName(body.name);
      if (!name) return json({ error: "Add your name." }, 400);
      const phone = phoneNumber(body.phone);
      if (!phone) return json({ error: "Enter a valid phone number." }, 400);
      const instagram = rsvpInstagram(body.instagram);
      // A bot: tell it it worked, and keep nothing.
      if (String(body.extra ?? "").trim()) {
        return json({ status: "confirmed", rsvp: { event: r.id, ref: ref(crypto.randomUUID()), name, phone, instagram: instagram ?? "" } });
      }
      const off = await switchedOff(now);
      const added = await addRsvp(db, r, { name, phone, instagram }, off);
      if ("error" in added) return json({ error: added.error }, 409);
      return json({ status: added.status, rsvp: rsvpOut(r, added.row) });
    }

    if (body.action === "apply") {
      const c = callOf(body.event);
      if (!c) return json({ error: "Choose an event." }, 400);
      if (now >= Date.parse(c.closes)) return json({ error: "Applications have closed." }, 410);
      const name = personName(body.name);
      if (!name) return json({ error: "Add your name." }, 400);
      const phone = phoneNumber(body.phone);
      if (!phone) return json({ error: "Enter a valid phone number." }, 400);
      const instagram = rsvpInstagram(body.instagram);
      const topic = topicText(body.topic);
      if (!topic) return json({ error: "Tell us your topic." }, 400);
      if (typeof body.slideshow !== "boolean") return json({ error: "Say whether you'll have a slideshow." }, 400);
      const slideshow = body.slideshow;
      const out = (id: string, status: "received" | "updated") =>
        json({ status, application: { event: c.id, ref: ref(id), name, phone, instagram: instagram ?? "", topic, slideshow } });
      // A bot: tell it it worked, and keep nothing.
      if (String(body.extra ?? "").trim()) return out(crypto.randomUUID(), "received");
      const off = await switchedOff(now);
      if (off.has(`${c.id}-presenters`)) return json({ error: "Applications have closed." }, 409);
      const fields = { name, instagram, topic, slideshow, updated_at: new Date(now).toISOString() };
      const { data: found, error: findErr } = await db
        .from("presenter_applications").select("id").eq("event", c.event).eq("phone", phone).maybeSingle();
      if (findErr) throw findErr;
      if (found) {
        const { error } = await db.from("presenter_applications").update(fields).eq("id", (found as { id: string }).id);
        if (error) throw error;
        return out((found as { id: string }).id, "updated");
      }
      const { data: row, error } = await db
        .from("presenter_applications").insert({ event: c.event, phone, ...fields }).select("id").single();
      if (error) {
        // The same number, a moment ago (a double tap).
        if (error.code === "23505") {
          const { data: again } = await db.from("presenter_applications").select("id").eq("event", c.event).eq("phone", phone).maybeSingle();
          if (again) {
            await db.from("presenter_applications").update(fields).eq("id", (again as { id: string }).id);
            return out((again as { id: string }).id, "updated");
          }
        }
        throw error;
      }
      return out((row as { id: string }).id, "received");
    }

    if (body.action === "checkout") {
      // A page from before the BLEKO night went free (its tickets are "bleko-tickets" now).
      if (body.product === "bleko") return json({ error: "This page is out of date — reload it to RSVP or get tickets." }, 410);
      const p = productOf(body.product);
      if (!p) return json({ error: "Choose tickets or a stall." }, 400);
      if (now >= Date.parse(p.salesEnd)) {
        const why = p.stall ? "Stall bookings have closed." : p.doorPrice ? `Online tickets have closed — it's $${p.doorPrice} at the door.` : "Ticket sales have closed.";
        return json({ error: why }, 410);
      }
      if (p.salesStart && now < Date.parse(p.salesStart)) {
        return json({ error: `Tickets go on sale at ${p.onSaleFrom}.` }, 409);
      }
      const quantity = Math.floor(Number(body.quantity ?? 1));
      if (!Number.isFinite(quantity) || quantity < 1 || quantity > p.maxPerOrder) {
        return json({ error: p.stall ? "One stall per booking." : `Choose between 1 and ${p.maxPerOrder} tickets.` }, 400);
      }
      // Only ever send the buyer back to our own site.
      const origin = req.headers.get("origin");
      if (!body.return_url || !origin || new URL(body.return_url).origin !== origin) {
        return json({ error: "Invalid return URL." }, 400);
      }

      const off = await switchedOff(now);
      const held = await hold(db, stripe, p, quantity, now, off);
      if ("error" in held) return json({ error: held.error }, 409);
      const { order, total } = held;

      const metadata = { ticket_order_id: order.id, event: p.event, kind: "ticket", product: p.id };
      let session: Stripe.Checkout.Session;
      try {
        session = await stripe.checkout.sessions.create({
          mode: "payment",
          ui_mode: "embedded",
          redirect_on_completion: "if_required",
          return_url: `${body.return_url}?session_id={CHECKOUT_SESSION_ID}`,
          line_items: [
            {
              quantity,
              price_data: {
                currency: CURRENCY,
                unit_amount: Math.round(p.price * 100),
                product_data: { name: p.item, description: p.details },
              },
            },
          ],
          submit_type: p.stall ? "book" : "pay",
          expires_at: Math.floor(now / 1000) + SESSION_MINUTES * 60,
          metadata,
          payment_intent_data: {
            metadata,
            description: p.stall ? "KNOTS 3rd Space — pop-up stall" : `KNOTS 3rd Space — ${p.label} × ${quantity}`,
            statement_descriptor_suffix: p.descriptor,
          },
          // A stall needs to know who's coming: the brand, its Instagram, and a number for the day.
          ...(p.stall
            ? {
                phone_number_collection: { enabled: true },
                custom_fields: [
                  {
                    key: "brand",
                    label: { type: "custom" as const, custom: "Brand name" },
                    type: "text" as const,
                    text: { maximum_length: 80 },
                  },
                  {
                    key: "instagram",
                    label: { type: "custom" as const, custom: "Brand Instagram" },
                    type: "text" as const,
                    optional: true,
                    text: { maximum_length: 60 },
                  },
                ],
              }
            : {}),
        });
      } catch (err) {
        await db.from("orders").update({ status: "cancelled" }).eq("id", order.id);
        throw err;
      }
      await db.from("orders").update({ payment_id: session.id }).eq("id", order.id);

      return json({
        client_secret: session.client_secret,
        publishable_key: publishableKey,
        session_id: session.id,
        product: p.id,
        quantity,
        price: p.price,
        total,
      });
    }

    if (body.action === "confirm") {
      const sessionId = String(body.session_id ?? "");
      if (!sessionId.startsWith("cs_")) return json({ error: "Missing session id." }, 400);
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const orderId = session.metadata?.ticket_order_id;
      const p = productOf(session.metadata?.product);
      if (!orderId || !p || session.metadata?.event !== p.event) return json({ error: "Not a 3rd Space booking." }, 404);

      const paid = session.status === "complete" && session.payment_status !== "unpaid";
      if (!paid) return json({ status: session.status, booking: null });

      await markPaid(db, p, orderId, session);
      const { data: row } = await db.from("orders").select("items").eq("id", orderId).maybeSingle();
      const items = (row?.items ?? []) as Item[];
      return json({
        status: "paid",
        booking: {
          product: p.id,
          ref: ref(orderId),
          name: session.customer_details?.name ?? null,
          email: session.customer_details?.email ?? null,
          quantity: items.reduce((n, it) => n + (Number(it.quantity) || 0), 0),
          total: (session.amount_total ?? 0) / 100,
          currency: (session.currency ?? CURRENCY).toUpperCase(),
          ...(p.stall ? stallDetails(session) : {}),
        },
      });
    }

    // The buyer closed the payment form: give their places back straight away
    // rather than holding them for the rest of the session.
    if (body.action === "release") {
      const sessionId = String(body.session_id ?? "");
      if (!sessionId.startsWith("cs_")) return json({ error: "Missing session id." }, 400);
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const orderId = session.metadata?.ticket_order_id;
      const p = productOf(session.metadata?.product);
      if (!orderId || !p || session.metadata?.event !== p.event) return json({ error: "Not a 3rd Space booking." }, 404);
      if (session.status === "open") {
        await stripe.checkout.sessions.expire(sessionId);
        await db.from("orders").update({ status: "cancelled" }).eq("id", orderId).eq("status", "pending");
        return json({ released: true });
      }
      return json({ released: false, status: session.status });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (err) {
    console.error(err);
    return json({ error: "Something went wrong — please try again." }, 500);
  }
});
