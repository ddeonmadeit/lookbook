import { afterEach, describe, expect, it } from "vitest";
import {
  DAYS,
  K3S,
  PRICES,
  SLOTS,
  type K3sAvailability,
  dayLabel,
  priceOf,
  rsvpState,
  saleState,
  saveBooking,
  saveRsvp,
  savedBookings,
  savedRsvps,
} from "@/lib/k3s";

const av = (over: Partial<K3sAvailability> = {}): K3sAvailability => ({
  version: 2,
  currency: "AUD",
  products: { stall: { price: 75, status: "on-sale", max_per_order: 1 } },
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
      ["day 12pm–6pm: Live art · curated sounds · paint & sip", "night 6pm–10pm: Art exhibition · atlantisonajetski listening party"],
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

  it("is $10 entry for the art exhibition, day and night; the BLEKO night takes RSVPs, with $15 tickets at the door; the rest is free", () => {
    const events = DAYS.flatMap((d) => d.events.map((e) => ({ ...e, date: d.date })));
    const paid = events.filter((e) => e.entry === "paid").map((e) => `${e.date} ${e.slot}: $${e.price}`);
    expect(paid).toEqual(["2026-12-18 day: $10", "2026-12-18 night: $10"]);
    // One ticket covers both, and the card says so (at the price the sessions show).
    expect(DAYS[0].note).toBe("One $10 ticket covers the day and the night, whichever you buy it for.");
    expect(DAYS.filter((d) => d.note).map((d) => d.date)).toEqual(["2026-12-18"]);
    const rsvp = events.filter((e) => e.entry === "rsvp").map((e) => `${e.date} ${e.slot}: ${e.blurb}`);
    expect(rsvp).toEqual(["2026-12-19 night: $15 tickets at the door."]);
    expect(events.filter((e) => e.entry === "free").map((e) => `${e.date} ${e.slot}`)).toEqual([
      "2026-12-19 day",
      "2026-12-20 day",
      "2026-12-20 night",
    ]);
    // A price only where entry is paid, and always a real one there.
    expect(events.every((e) => (e.entry === "paid" ? (e.price ?? 0) > 0 : e.price === undefined))).toBe(true);
    // Tickets come up twice: the BLEKO night's at the door, and what an art exhibition one covers.
    expect(JSON.stringify(DAYS).match(/ticket/gi)).toHaveLength(2);
  });

  it("takes brand stall bookings ($75) at the market only", () => {
    const withStalls = DAYS.flatMap((d) => d.events.filter((e) => e.stalls).map(() => d.date));
    expect(withStalls).toEqual(["2026-12-20"]);
    expect(PRICES.stall).toBe(75);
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
    expect(saleState(av({ products: { stall: { price: 75, status: "closed", max_per_order: 1 } } }), false, "stall")).toBe("closed");
    expect(rsvpState(av(), false, "bleko")).toBe("open");
    expect(rsvpState(av({ rsvp: { bleko: { status: "full" } } }), false, "bleko")).toBe("full");
    expect(rsvpState(av({ rsvp: { bleko: { status: "closed" } } }), false, "bleko")).toBe("closed");
  });
  it("treats an answer from before RSVPs existed as not open yet", () => {
    expect(rsvpState(av({ rsvp: undefined }), false, "bleko")).toBe("unavailable");
  });
  it("prices from the server, falling back to the known price", () => {
    expect(priceOf(null, "stall")).toBe(75);
    expect(priceOf(av({ products: { stall: { price: 60, status: "on-sale", max_per_order: 1 } } }), "stall")).toBe(60);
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
