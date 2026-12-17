/**
 * Knots 3rd Space: 83 Oxford St, Sydney, 18–24 December 2026. What's on each
 * day (as on the schedule poster), and the three things the page takes care of,
 * all through supabase/functions/k3s-tickets: $10 day tickets for the Paint & Sip
 * Art Exhibition (one covers both sessions, the art exhibition and the paint &
 * sip), stalls brands can book at
 * the Local Brands Market, the BLEKO Takeover (free for anyone on its RSVP
 * list, which closes at 4pm that day ("Guest list full"), then $15 tickets), and
 * Unpopular Opinions Night ($9 online until it starts, $15 at the door).
 * Ticket holders, stalls and the list are all in the dashboard. Everything else
 * is free and open.
 *
 * To add a day, a session, times or a flyer, edit DAYS below.
 */

export const K3S = {
  name: "Knots 3rd Space",
  venue: "83 Oxford St, Sydney",
  mapsUrl: "https://www.google.com/maps/search/?api=1&query=83+Oxford+St%2C+Sydney+NSW",
  dates: "18–24 December 2026",
  datesShort: "18–24 Dec",
  /** Days still to be announced: open for people to bring their own event. */
  more: "21–24 Dec",
  /** Where to get in touch about using the space. */
  instagram: "knots.raw",
  /** When the BLEKO night's free RSVPs close (the function's time); then it's $15 tickets. */
  blekoRsvpBy: "4pm on Sat 19 Dec",
  /** Unpopular Opinions Night: tickets online until it starts (the function's time), then at the door for this. */
  opinionsOnlineUntil: "6pm on the night",
  opinionsDoorPrice: 15,
} as const;

/**
 * Entry sold on the page: the art exhibition (one day ticket for both its sessions), the
 * BLEKO night once its free RSVPs close, and Unpopular Opinions Night.
 */
export type TicketId = "art" | "bleko-tickets" | "opinions";

/** What's for sale: tickets, and brand stalls at the market. */
export type ProductId = TicketId | "stall";

/** Shown until the server says otherwise (it decides the real prices). */
export const PRICES: Record<ProductId, number> = { art: 10, "bleko-tickets": 15, stall: 75, opinions: 9 };

/** Free-entry nights with an RSVP list. */
export type RsvpId = "bleko" | "atlantis";

export interface K3sEvent {
  slot: "day" | "sunset" | "night";
  /** What's on, e.g. "Live art · curated sounds · paint & sip". */
  title: string;
  /** A line under it, e.g. who's hosting. */
  blurb?: string;
  /** e.g. "12pm–6pm". Leave out until it's known: the page just says Day, Sunset or Night. */
  time?: string;
  /**
   * Free and open, free with an RSVP (the BLEKO night), or a ticket: the day's (the art exhibition)
   * or, with `tickets`, its own (Unpopular Opinions Night).
   */
  entry: "free" | "rsvp" | "ticket";
  /** Brands can book a stall for this one. */
  stalls?: boolean;
  /** Tickets for this session, sold on the page: the BLEKO night's once its RSVPs close, and Unpopular Opinions Night's. */
  tickets?: TicketId;
  /**
   * With the day's ticket: its tag, "{price}" becoming the price ("{price} day ticket",
   * "Same {price} ticket"). Without one: "$10 entry".
   */
  tag?: string;
  /** Its free RSVP list: the BLEKO night's, or the listening party's. */
  rsvp?: RsvpId;
  /**
   * Its place on the page, for links straight to this one session: knotsss.com/knots-3rd-space#opinions
   * (and the short knotsss.com/opinions, its own route) open the page on it.
   */
  anchor?: string;
}

/** What the page calls each part of the day, in the order they happen. */
export const SLOTS: Record<K3sEvent["slot"], string> = { day: "Day", sunset: "Sunset", night: "Night" };

export interface K3sDay {
  /** Sydney date, yyyy-mm-dd. */
  date: string;
  /** The day's name, as on the schedule. */
  title: string;
  /** Tickets sold on the page, good for the whole day (day and night): which ones. */
  tickets?: TicketId;
  /** What one ticket covers, under the day's name ("{price}" becomes the price). */
  ticketNote?: string;
  /**
   * Its place on the page, for links straight to it: knotsss.com/knots-3rd-space#bleko (and the
   * short knotsss.com/bleko, its own route) open the page on this day's card.
   */
  anchor?: string;
  /** The flyer's image (an import from src/assets/k3s), or null: the card shows without one. */
  flyer: string | null;
  events: K3sEvent[];
}

export const DAYS: K3sDay[] = [
  {
    date: "2026-12-18",
    title: "Paint & Sip Art Exhibition",
    tickets: "art",
    ticketNote:
      "One {price} day ticket covers both sessions: live art, live music and the art exhibition (12pm–5pm), then the paint & sip (5pm–8pm). The atlantisonajetski listening party after (8pm–late) is free: just RSVP below.",
    flyer: null,
    events: [
      // One ticket for both: bought for either, it's good for the other.
      { slot: "day", time: "12pm–5pm", title: "Live art · live music · art exhibition", entry: "ticket", tag: "{price} day ticket" },
      { slot: "sunset", time: "5pm–8pm", title: "Paint & sip", entry: "ticket", tag: "Same {price} ticket" },
      // Its own thing: free with an RSVP, not part of the day's ticket.
      { slot: "night", time: "8pm–Late", title: "atlantisonajetski listening party", entry: "rsvp", rsvp: "atlantis" },
    ],
  },
  {
    date: "2026-12-19",
    title: "BLEKO Takeover",
    anchor: "bleko",
    flyer: null,
    events: [
      { slot: "day", time: "12pm–8pm", title: "Art · clothing · open DJ", entry: "free" },
      { slot: "night", time: "8pm–2am", title: "DJs · performances · drinks", blurb: "$15 tickets at the door.", entry: "rsvp", rsvp: "bleko", tickets: "bleko-tickets" },
    ],
  },
  {
    date: "2026-12-20",
    title: "Local Brands Market",
    flyer: null,
    events: [
      { slot: "day", time: "12pm–4pm", title: "Vintage & local brand stalls · DJs", entry: "free", stalls: true },
      { slot: "night", time: "6pm–12am", title: "Unpopular Opinions Night", blurb: "Hosted by Daniel Ngabz", entry: "ticket", tickets: "opinions", anchor: "opinions" },
    ],
  },
];

/** "Fri" and "18 Dec" for a Sydney date. */
/** Where a link straight to part of the page lands (#bleko: a day's card; #opinions: one session), or null. */
export function linkTarget(anchor: string): { day: K3sDay; event?: K3sEvent } | null {
  for (const day of DAYS) {
    if (day.anchor === anchor) return { day };
    const event = day.events.find((e) => e.anchor === anchor);
    if (event) return { day, event };
  }
  return null;
}

export function dayLabel(date: string) {
  const at = new Date(`${date}T12:00:00+11:00`);
  const part = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", ...opts }).format(at);
  return { weekday: part({ weekday: "short" }), date: `${part({ day: "numeric" })} ${part({ month: "short" })}` };
}

export interface ProductState {
  price: number;
  /** "soon": not on sale yet (BLEKO tickets, until the guest list closes). */
  status: "on-sale" | "sold-out" | "closed" | "soon";
  max_per_order: number;
}

export interface K3sAvailability {
  version: number;
  currency: string;
  products: Partial<Record<ProductId, ProductState>>;
  /** Whether each RSVP list is taking names. Never how many are on it. */
  rsvp?: Partial<Record<RsvpId, { status: "open" | "full" | "closed" }>>;
  /** Calls for presenters ("Be a presenter"): whether applications are open. */
  apply?: Partial<Record<CallId, { status: "open" | "closed" }>>;
}

/** Nights that take applications to present: Unpopular Opinions Night. */
export type CallId = "opinions";

/** Whether a night takes presenter applications right now: waiting, off (unreachable or too old an answer), open or closed. */
export function applyState(availability: K3sAvailability | null, failed: boolean, id: CallId): "loading" | "unavailable" | "open" | "closed" {
  const c = availability?.apply?.[id];
  if (c) return c.status;
  return failed || availability ? "unavailable" : "loading";
}

/** A presenter application, as the server took it. */
export interface K3sApplication {
  event: CallId;
  ref: string;
  name: string;
  phone: string;
  instagram: string;
  topic: string;
  slideshow: boolean;
}

export type SaleState = "loading" | "unavailable" | "on-sale" | "sold-out" | "closed" | "soon";

/** Where one product stands: waiting for the server, off (it can't be reached), or its status. */
export function saleState(availability: K3sAvailability | null, failed: boolean, product: ProductId): SaleState {
  const p = availability?.products?.[product];
  if (p) return p.status;
  // An answer without it is from before it went on sale: as good as unreachable.
  return failed || availability ? "unavailable" : "loading";
}

export const priceOf = (availability: K3sAvailability | null, product: ProductId) =>
  availability?.products?.[product]?.price ?? PRICES[product];

/** The most one order can ask for: the server's say (never how many are left), or one stall / 10 tickets until it's heard from. */
export const maxPerOrder = (availability: K3sAvailability | null, product: ProductId) =>
  Math.max(1, availability?.products?.[product]?.max_per_order ?? (product === "stall" ? 1 : 10));

export type RsvpState = "loading" | "unavailable" | "open" | "full" | "closed";

/** Where an RSVP list stands: waiting for the server, off (it can't be reached), or its status. */
export function rsvpState(availability: K3sAvailability | null, failed: boolean, id: RsvpId): RsvpState {
  const r = availability?.rsvp?.[id];
  if (r) return r.status;
  // An answer without RSVP lists is from before they existed: as good as unreachable.
  return failed || availability ? "unavailable" : "loading";
}

/** A stall booked or tickets bought on this device, kept so they're still here after a reload. */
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

/** Newest first, never the same ref twice; private browsing just won't keep it. */
function keptList<T extends { ref: string }>(key: string, valid: (x: T) => boolean) {
  const read = (): T[] => {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(raw) ? raw.filter((x): x is T => Boolean(x) && typeof x.ref === "string" && valid(x)) : [];
    } catch {
      return [];
    }
  };
  const save = (item: T): T[] => {
    const list = [item, ...read().filter((x) => x.ref !== item.ref)];
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch {
      /* private browsing */
    }
    return list;
  };
  return { read, save };
}

const bookings = keptList<K3sBooking>("knots-3rd-space-bookings", (b) => Object.keys(PRICES).includes(b.product));
export const savedBookings = bookings.read;
export const saveBooking = bookings.save;

/** An RSVP made on this device: shown as "You're on the list", even after a reload. */
export interface K3sRsvp {
  event: RsvpId;
  ref: string;
  name: string;
  /** International form, e.g. +61412345678. */
  phone: string;
  instagram: string;
}

const rsvps = keptList<K3sRsvp>("knots-3rd-space-rsvps", (r) => (r.event === "bleko" || r.event === "atlantis") && typeof r.name === "string");
export const savedRsvps = rsvps.read;
export const saveRsvp = rsvps.save;
