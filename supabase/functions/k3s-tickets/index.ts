// Knots 3rd Space (83 Oxford St, Sydney, 18–24 Dec 2026), sold on
// knotsss.com/knots-3rd-space:
//   • tickets to the KNOTS X BLEKO End of Year Party (night of 19 Dec), and
//   • stalls at the local brands pop-up (20 Dec), for brands to book.
// Everything else that week is free, so there's nothing to sell for it.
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
// The owner can also mark either sold out by hand, whatever's left:
// https://knotsss.com/knots-3rd-space/controls.json (in the repo at
// public/knots-3rd-space/controls.json). Those switches can only stop sales.

import Stripe from "npm:stripe@17";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const CURRENCY = "aud";
const VENUE = "Knots 3rd Space, 83 Oxford St, Sydney";

/** What's for sale. Prices in AUD; capacities are never shown to anyone. */
const PRODUCTS = {
  bleko: {
    id: "bleko",
    event: "k3s-2026-bleko",
    /** On Stripe's form and the buyer's receipt. */
    item: "KNOTS X BLEKO End of Year Party — Entry",
    details: `${VENUE} · Sat 19 Dec 2026, night`,
    price: 10,
    capacity: 200,
    /** Anyone can buy as many as they like, up to every ticket there is. */
    maxPerOrder: 200,
    /** Sales close once the night's over. */
    salesEnd: "2026-12-20T04:00:00+11:00",
    /** Card statements read "KNOTS* BLEKO PARTY". */
    descriptor: "BLEKO PARTY",
    stall: false,
  },
  stall: {
    id: "stall",
    event: "k3s-2026-stall",
    item: "Brand stall — Local brands pop-up",
    details: `${VENUE} · Sun 20 Dec 2026, day`,
    price: 150,
    capacity: 10,
    /** One stall per booking: a brand wanting two books twice. */
    maxPerOrder: 1,
    /** Bookings close the midnight before the pop-up. */
    salesEnd: "2026-12-20T00:00:00+11:00",
    descriptor: "POPUP STALL",
    stall: true,
  },
} as const;
type ProductId = keyof typeof PRODUCTS;
type Product = (typeof PRODUCTS)[ProductId];
const productOf = (id: unknown): Product | null =>
  typeof id === "string" && id in PRODUCTS ? PRODUCTS[id as ProductId] : null;

/** Lets the page and dashboard tell this version from later ones. */
const VERSION = 1;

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
      const ids = Object.keys(PRODUCTS);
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
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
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
    update.notes = ["Pop-up stall", brand && `Brand: ${brand}`, instagram && `Instagram: ${instagram}`].filter(Boolean).join(" · ");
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

type Status = "on-sale" | "sold-out" | "closed";

/** Whether something can be bought right now. Never how many are left. */
function statusOf(p: Product, live: Order[], off: Set<string>, now: number): Status {
  if (now >= Date.parse(p.salesEnd)) return "closed";
  // An unsettled hold still counts: better a place waits than gets sold twice.
  if (off.has(p.id) || quantityOf(live) >= p.capacity) return "sold-out";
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
    const left = off.has(p.id) ? 0 : Math.max(0, p.capacity - used);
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
        notes: p.stall ? "Pop-up stall" : "KNOTS X BLEKO ticket",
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
    if (quantityOf(ahead) + quantity <= p.capacity) return { order: order as { id: string }, total } as const;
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
      return json({ version: VERSION, currency: CURRENCY.toUpperCase(), products });
    }

    if (body.action === "checkout") {
      const p = productOf(body.product);
      if (!p) return json({ error: "Choose tickets or a stall." }, 400);
      if (now >= Date.parse(p.salesEnd)) {
        return json({ error: p.stall ? "Stall bookings have closed." : "Ticket sales have closed." }, 410);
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
            description: p.stall ? "KNOTS 3rd Space — pop-up stall" : `KNOTS X BLEKO × ${quantity}`,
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
