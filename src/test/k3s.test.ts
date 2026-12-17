import { afterEach, describe, expect, it } from "vitest";
import {
  DAYS,
  linkTarget,
  K3S,
  PRICES,
  SLOTS,
  type K3sAvailability,
  dayLabel,
  maxPerOrder,
  priceOf,
  rsvpState,
  saleState,
  saveBooking,
  saveRsvp,
  savedBookings,
  savedRsvps,
} from "@/lib/k3s";

const av = (over: Partial<K3sAvailability> = {}): K3sAvailability => ({
  version: 3,
  currency: "AUD",
  products: {
    art: { price: 10, status: "on-sale", max_per_order: 10 },
    "bleko-tickets": { price: 15, status: "soon", max_per_order: 10 },
    stall: { price: 75, status: "on-sale", max_per_order: 1 },
    opinions: { price: 9, status: "on-sale", max_per_order: 10 },
  },
  rsvp: { bleko: { status: "open" } },
  ...over,
});

describe("Knots 3rd Space", () => {
  it("is at 83 Oxford St, 18–24 December", () => {
    expect(K3S.venue).toBe("83 Oxford St, Sydney");
    expect(K3S.dates).toBe("18–24 December 2026");
  });

  it("has three days so far, named as on the schedule", () => {
    expect(DAYS.map((d) => [dayLabel(d.date), d.title])).toEqual([
      [{ weekday: "Fri", date: "18 Dec" }, "Paint & Sip Art Exhibition"],
      [{ weekday: "Sat", date: "19 Dec" }, "BLEKO Takeover"],
      [{ weekday: "Sun", date: "20 Dec" }, "Local Brands Market"],
    ]);
  });

  it("has the schedule's sessions and times", () => {
    expect(DAYS.map((d) => d.events.map((e) => `${e.slot} ${e.time}: ${e.title}${e.blurb ? ` (${e.blurb})` : ""}`))).toEqual([
      ["day 12pm–5pm: Live art · live music · art exhibition", "sunset 5pm–8pm: Paint & sip", "night 8pm–Late: atlantisonajetski listening party"],
      ["day 12pm–8pm: Art · clothing · open DJ", "night 8pm–2am: DJs · performances · drinks ($15 tickets at the door.)"],
      ["day 12pm–4pm: Vintage & local brand stalls · DJs", "night 6pm–12am: Unpopular Opinions Night (Hosted by Daniel Ngabz)"],
    ]);
  });

  it("keeps every day in order: day, sunset, night", () => {
    const order = Object.keys(SLOTS);
    expect(order).toEqual(["day", "sunset", "night"]);
    for (const day of DAYS) {
      const at = day.events.map((e) => order.indexOf(e.slot));
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
  });

  it("sells day tickets for the art exhibition ($10, one covers both sessions) and Unpopular Opinions Night ($9); the BLEKO night takes RSVPs; the rest is free", () => {
    const events = DAYS.flatMap((d) => d.events.map((e) => ({ ...e, date: d.date, ticket: e.tickets ?? d.tickets })));
    // Both sessions on the 18th are in with the day's ticket; Unpopular Opinions Night has its own. All sold on the page.
    expect(events.filter((e) => e.entry === "ticket").map((e) => `${e.date} ${e.slot}: ${e.ticket}`)).toEqual([
      "2026-12-18 day: art",
      "2026-12-18 sunset: art",
      "2026-12-20 night: opinions",
    ]);
    // One ticket for both of the 18th's sessions, and their tags say so.
    const fri = DAYS.find((d) => d.date === "2026-12-18");
    expect(fri?.events.filter((e) => e.entry === "ticket").map((e) => e.tag)).toEqual(["{price} day ticket", "Same {price} ticket"]);
    expect(fri?.ticketNote).toMatch(/^One \{price\} day ticket covers both sessions: .*\(12pm–5pm\), then the paint & sip \(5pm–8pm\)\. The atlantisonajetski listening party after \(8pm–late\) is free/);
    expect(DAYS.filter((d) => d.tickets).map((d) => [d.date, d.tickets])).toEqual([["2026-12-18", "art"]]);
    expect(PRICES.art).toBe(10);
    expect(PRICES.opinions).toBe(9);
    // Every session that needs a ticket has one to sell.
    expect(events.filter((e) => e.entry === "ticket").every((e) => Boolean(e.ticket))).toBe(true);
    // Free with an RSVP: the listening party (its own thing, 8pm–late) and the BLEKO night.
    const rsvp = events.filter((e) => e.entry === "rsvp").map((e) => `${e.date} ${e.slot}: ${e.rsvp}`);
    expect(rsvp).toEqual(["2026-12-18 night: atlantis", "2026-12-19 night: bleko"]);
    expect(events.filter((e) => e.entry === "free").map((e) => `${e.date} ${e.slot}`)).toEqual(["2026-12-19 day", "2026-12-20 day"]);
    // The only tickets the schedule's words mention are the BLEKO night's, at the door.
    const words = DAYS.flatMap((d) => [d.title, ...d.events.flatMap((e) => [e.title, e.blurb ?? ""])]).join(" ");
    expect(words.match(/ticket/gi)).toHaveLength(1);
  });

  it("closes the BLEKO night's free RSVPs at 4pm on the day, then sells $15 tickets for it", () => {
    const night = DAYS.find((d) => d.date === "2026-12-19")?.events.find((e) => e.slot === "night");
    expect(night).toMatchObject({ entry: "rsvp", tickets: "bleko-tickets", blurb: "$15 tickets at the door." });
    expect(PRICES["bleko-tickets"]).toBe(15);
    expect(K3S.blekoRsvpBy).toBe("4pm on Sat 19 Dec");
    expect(DAYS.flatMap((d) => d.events).filter((e) => e.tickets).map((e) => e.tickets)).toEqual(["bleko-tickets", "opinions"]);
  });

  it("sells $9 tickets for Unpopular Opinions Night online until it starts, then it's $15 at the door", () => {
    const night = DAYS.find((d) => d.date === "2026-12-20")?.events.find((e) => e.slot === "night");
    expect(night).toMatchObject({ title: "Unpopular Opinions Night", blurb: "Hosted by Daniel Ngabz", entry: "ticket", tickets: "opinions" });
    expect(PRICES.opinions).toBe(9);
    expect(K3S.opinionsOnlineUntil).toBe("6pm on the night");
    expect(K3S.opinionsDoorPrice).toBe(15);
  });

  it("takes brand stall bookings ($75) at the market only", () => {
    const withStalls = DAYS.flatMap((d) => d.events.filter((e) => e.stalls).map(() => d.date));
    expect(withStalls).toEqual(["2026-12-20"]);
    expect(PRICES.stall).toBe(75);
  });

  it("has a link straight to Unpopular Opinions Night (#opinions; knotsss.com/opinions), the session itself", () => {
    const anchored = DAYS.flatMap((d) => d.events.filter((e) => e.anchor).map((e) => [d.date, e.slot, e.anchor]));
    expect(anchored).toEqual([["2026-12-20", "night", "opinions"]]);
    expect(linkTarget("opinions")?.event).toMatchObject({ title: "Unpopular Opinions Night", tickets: "opinions" });
    expect(linkTarget("opinions")?.day.date).toBe("2026-12-20");
    expect(linkTarget("bleko")).toMatchObject({ day: { title: "BLEKO Takeover" } });
    expect(linkTarget("bleko")?.event).toBeUndefined();
    expect(linkTarget("nope")).toBeNull();
    // Every link's name is used once, across days and sessions.
    const names = [...DAYS.map((d) => d.anchor), ...DAYS.flatMap((d) => d.events.map((e) => e.anchor))].filter(Boolean);
    expect(new Set(names).size).toBe(names.length);
  });

  it("has a link straight to the BLEKO night (#bleko; knotsss.com/bleko)", () => {
    expect(DAYS.filter((d) => d.anchor).map((d) => [d.date, d.anchor])).toEqual([["2026-12-19", "bleko"]]);
    expect(DAYS.find((d) => d.anchor === "bleko")?.events.some((e) => e.entry === "rsvp")).toBe(true);
  });

  it("points 21–24 Dec at @knots.raw", () => {
    expect(K3S.more).toBe("21–24 Dec");
    expect(K3S.instagram).toBe("knots.raw");
  });

  it("has no flyers yet (each day shows without one until it has one)", () => {
    expect(DAYS.every((d) => d.flyer === null)).toBe(true);
  });
});

describe("what's open", () => {
  it("waits for the server, and says so if it can't be reached", () => {
    expect(saleState(null, false, "stall")).toBe("loading");
    expect(saleState(null, true, "stall")).toBe("unavailable");
    expect(rsvpState(null, false, "bleko")).toBe("loading");
    expect(rsvpState(null, true, "bleko")).toBe("unavailable");
  });
  it("follows the server", () => {
    expect(saleState(av(), false, "stall")).toBe("on-sale");
    expect(saleState(av(), false, "art")).toBe("on-sale");
    expect(saleState(av(), false, "bleko-tickets")).toBe("soon");
    expect(saleState(av(), false, "opinions")).toBe("on-sale");
    expect(saleState(av({ products: { art: { price: 10, status: "sold-out", max_per_order: 10 } } }), false, "art")).toBe("sold-out");
    expect(saleState(av({ products: { stall: { price: 75, status: "closed", max_per_order: 1 } } }), false, "stall")).toBe("closed");
    expect(rsvpState(av(), false, "bleko")).toBe("open");
    expect(rsvpState(av({ rsvp: { bleko: { status: "full" } } }), false, "bleko")).toBe("full");
    expect(rsvpState(av({ rsvp: { bleko: { status: "closed" } } }), false, "bleko")).toBe("closed");
  });
  it("treats an answer from before RSVPs existed as not open yet", () => {
    expect(rsvpState(av({ rsvp: undefined }), false, "bleko")).toBe("unavailable");
  });
  it("treats an answer from before art exhibition tickets as not on sale yet", () => {
    expect(saleState(av({ products: { stall: { price: 75, status: "on-sale", max_per_order: 1 } } }), false, "art")).toBe("unavailable");
    expect(saleState(av({ products: { stall: { price: 75, status: "on-sale", max_per_order: 1 } } }), false, "stall")).toBe("on-sale");
  });
  it("prices from the server, falling back to the known price", () => {
    expect(priceOf(null, "stall")).toBe(75);
    expect(priceOf(null, "art")).toBe(10);
    expect(priceOf(av({ products: { stall: { price: 60, status: "on-sale", max_per_order: 1 } } }), "stall")).toBe(60);
  });
  it("lets one order have as many tickets as the server says (10 until it's heard from), and one stall", () => {
    expect(maxPerOrder(null, "art")).toBe(10);
    expect(maxPerOrder(null, "stall")).toBe(1);
    expect(maxPerOrder(null, "bleko-tickets")).toBe(10);
    expect(maxPerOrder(null, "opinions")).toBe(10);
    expect(maxPerOrder(av(), "art")).toBe(10);
    expect(maxPerOrder(av({ products: { art: { price: 10, status: "on-sale", max_per_order: 4 } } }), "art")).toBe(4);
    expect(maxPerOrder(av({ products: { art: { price: 10, status: "on-sale", max_per_order: 0 } } }), "art")).toBe(1);
  });
  it("never carries a count", () => {
    const a = av();
    for (const p of Object.values(a.products)) expect(Object.keys(p ?? {}).sort()).toEqual(["max_per_order", "price", "status"]);
    for (const r of Object.values(a.rsvp ?? {})) expect(Object.keys(r ?? {})).toEqual(["status"]);
  });
});

describe("kept on this device", () => {
  afterEach(() => localStorage.clear());
  const stall = { product: "stall" as const, ref: "KN-1", name: "Jo", email: null, quantity: 1, total: 75, currency: "AUD", brand: "Sunday Studio", instagram: "@sundaystudio" };
  const art = { product: "art" as const, ref: "KN-T", name: "Sam Lee", email: "sam@example.com", quantity: 2, total: 20, currency: "AUD" };
  const ari = { event: "bleko" as const, ref: "KN-A", name: "Ari Ng", phone: "+61412345678", instagram: "@ari.ng" };

  it("stall bookings: newest first, never twice", () => {
    saveBooking(stall);
    saveBooking({ ...stall, ref: "KN-2", brand: "Mo Goods" });
    const list = saveBooking({ ...stall, brand: "Sunday Studio Co" });
    expect(list.map((b) => [b.ref, b.brand])).toEqual([
      ["KN-1", "Sunday Studio Co"],
      ["KN-2", "Mo Goods"],
    ]);
    expect(savedBookings()).toEqual(list);
  });

  it("art exhibition, BLEKO and Unpopular Opinions tickets are kept alongside stalls", () => {
    saveBooking(stall);
    saveBooking(art);
    saveBooking({ ...art, product: "bleko-tickets", ref: "KN-B", total: 30 });
    const list = saveBooking({ ...art, product: "opinions", ref: "KN-U", total: 20 });
    expect(list.map((b) => [b.product, b.ref])).toEqual([
      ["opinions", "KN-U"],
      ["bleko-tickets", "KN-B"],
      ["art", "KN-T"],
      ["stall", "KN-1"],
    ]);
    expect(savedBookings()).toEqual(list);
  });

  it("RSVPs: newest first, the same ref replaced, not repeated", () => {
    saveRsvp(ari);
    saveRsvp({ ...ari, ref: "KN-B", name: "Bo" });
    const list = saveRsvp({ ...ari, name: "Ari Ng-Lee" });
    expect(list.map((r) => [r.ref, r.name])).toEqual([
      ["KN-A", "Ari Ng-Lee"],
      ["KN-B", "Bo"],
    ]);
    expect(savedRsvps()).toEqual(list);
  });

  it("ignores anything unreadable or not ours, including old BLEKO tickets", () => {
    localStorage.setItem("knots-3rd-space-bookings", "{not json");
    expect(savedBookings()).toEqual([]);
    localStorage.setItem(
      "knots-3rd-space-bookings",
      JSON.stringify([{ ref: "KN-9", product: "nye" }, { ref: "KN-8", product: "bleko", quantity: 2 }, null, { ref: 5 }]),
    );
    expect(savedBookings()).toEqual([]);
    localStorage.setItem("knots-3rd-space-rsvps", JSON.stringify([{ ref: "KN-7", event: "nye", name: "x" }, { ref: "KN-6", event: "bleko" }, "x"]));
    expect(savedRsvps()).toEqual([]);
  });
});
