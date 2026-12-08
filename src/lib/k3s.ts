/**
 * Knots 3rd Space: 83 Oxford St, Sydney, 18–24 December 2026. What's on each
 * day, from day to night, and the two things on sale (sold by supabase/functions/k3s-tickets):
 * tickets to the KNOTS X BLEKO party, and stalls at the local brands pop-up.
 * Everything else is free.
 *
 * To add a day, an event, times or a flyer, edit DAYS below.
 */

export const K3S = {
  name: "Knots 3rd Space",
  venue: "83 Oxford St, Sydney",
  mapsUrl: "https://www.google.com/maps/search/?api=1&query=83+Oxford+St%2C+Sydney+NSW",
  dates: "18–24 December 2026",
  datesShort: "18–24 Dec",
  /** Days on the page so far; the rest of the week is still to be announced. */
  more: "21–24 Dec",
} as const;

export type ProductId = "bleko" | "stall";

/** Shown until the server says otherwise (it decides the real price). */
export const PRICES: Record<ProductId, number> = { bleko: 10, stall: 150 };

export interface K3sEvent {
  slot: "day" | "sunset" | "night";
  title: string;
  blurb?: string;
  /** e.g. "12pm–6pm". Leave out until it's known: the page just says Day, Sunset or Night. */
  time?: string;
  /** Free, or tickets sold here. */
  entry: "free" | "bleko";
  /** Brands can book a stall for this one. */
  stalls?: boolean;
}

/** What the page calls each part of the day, in the order they happen. */
export const SLOTS: Record<K3sEvent["slot"], string> = { day: "Day", sunset: "Sunset", night: "Night" };

export interface K3sDay {
  /** Sydney date, yyyy-mm-dd. */
  date: string;
  /** The flyer's image (an import from src/assets/k3s), or null for a black placeholder. */
  flyer: string | null;
  events: K3sEvent[];
}

export const DAYS: K3sDay[] = [
  {
    date: "2026-12-18",
    flyer: null,
    events: [
      {
        slot: "day",
        title: "Live Visual Art",
        time: "12pm–5pm",
        blurb: "A DIY mural painted live, with artists and DJs, and the cypher from 3pm.",
        entry: "free",
      },
      { slot: "day", title: "Underground Artists Cypher", time: "3pm–5pm", entry: "free" },
      {
        slot: "night",
        title: "Art Exhibition",
        time: "5pm–12am",
        blurb: "Everything painted that day and work from artists across Sydney, with a live band and DJs.",
        entry: "free",
      },
    ],
  },
  {
    date: "2026-12-19",
    flyer: null,
    events: [
      { slot: "day", title: "Kickback Day Party", blurb: "A chill day party with a DJ.", entry: "free" },
      { slot: "night", title: "KNOTS X BLEKO End of Year Party", entry: "bleko" },
    ],
  },
  {
    date: "2026-12-20",
    flyer: null,
    events: [
      {
        slot: "day",
        title: "Local Brands Pop-Up",
        blurb: "Sydney clothing brands, each with a stall for the day.",
        entry: "free",
        stalls: true,
      },
    ],
  },
];

/** "Fri" and "18 Dec" for a Sydney date. */
export function dayLabel(date: string) {
  const at = new Date(`${date}T12:00:00+11:00`);
  const part = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", ...opts }).format(at);
  return { weekday: part({ weekday: "short" }), date: `${part({ day: "numeric" })} ${part({ month: "short" })}` };
}

export interface ProductState {
  price: number;
  status: "on-sale" | "sold-out" | "closed";
  max_per_order: number;
}

export interface K3sAvailability {
  version: number;
  currency: string;
  products: Partial<Record<ProductId, ProductState>>;
}

export type SaleState = "loading" | "unavailable" | "on-sale" | "sold-out" | "closed";

/** Where one product stands: waiting for the server, off (it can't be reached), or its status. */
export function saleState(availability: K3sAvailability | null, failed: boolean, product: ProductId): SaleState {
  const p = availability?.products?.[product];
  if (p) return p.status;
  return failed ? "unavailable" : "loading";
}

export const priceOf = (availability: K3sAvailability | null, product: ProductId) =>
  availability?.products?.[product]?.price ?? PRICES[product];

/** How many tickets one order can be: as many as there are (the server checks what's left). */
export const maxPerOrder = (availability: K3sAvailability | null, product: ProductId) =>
  Math.max(1, availability?.products?.[product]?.max_per_order ?? (product === "stall" ? 1 : 200));

/** A ticket or stall bought on this device, kept so it's still here after a reload. */
export interface K3sBooking {
  product: ProductId;
  ref: string;
  name: string | null;
  email: string | null;
  quantity: number;
  total: number;
  currency: string;
  brand?: string;
  instagram?: string;
}

const STORAGE_KEY = "knots-3rd-space-bookings";

export function savedBookings(): K3sBooking[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((b): b is K3sBooking => b && typeof b.ref === "string" && (b.product === "bleko" || b.product === "stall"))
      : [];
  } catch {
    return [];
  }
}

/** Newest first, never the same one twice. */
export function saveBooking(booking: K3sBooking): K3sBooking[] {
  const list = [booking, ...savedBookings().filter((b) => b.ref !== booking.ref)];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* private browsing: it just won't survive a reload */
  }
  return list;
}
