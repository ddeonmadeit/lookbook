import { afterEach, describe, expect, it } from "vitest";
import {
  DAYS,
  K3S,
  PRICES,
  SLOTS,
  type K3sAvailability,
  dayLabel,
  maxPerOrder,
  priceOf,
  saleState,
  saveBooking,
  savedBookings,
} from "@/lib/k3s";

const av = (over: Partial<K3sAvailability["products"]> = {}): K3sAvailability => ({
  version: 1,
  currency: "AUD",
  products: {
    bleko: { price: 10, status: "on-sale", max_per_order: 200 },
    stall: { price: 150, status: "on-sale", max_per_order: 1 },
    ...over,
  },
});

describe("Knots 3rd Space", () => {
  it("is at 83 Oxford St, 18–24 December", () => {
    expect(K3S.venue).toBe("83 Oxford St, Sydney");
    expect(K3S.dates).toBe("18–24 December 2026");
  });

  it("has three days so far: Fri 18, Sat 19 and Sun 20 Dec", () => {
    expect(DAYS.map((d) => d.date)).toEqual(["2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(DAYS.map((d) => dayLabel(d.date))).toEqual([
      { weekday: "Fri", date: "18 Dec" },
      { weekday: "Sat", date: "19 Dec" },
      { weekday: "Sun", date: "20 Dec" },
    ]);
  });

  it("lists each day's events in order", () => {
    expect(DAYS.map((d) => d.events.map((e) => `${e.slot}: ${e.title}`))).toEqual([
      ["day: Live Visual Art", "night: Art Exhibition"],
      ["day: Kickback Day Party", "night: KNOTS X BLEKO End of Year Party"],
      ["day: Local Brands Pop-Up"],
    ]);
  });

  it("times the 18th: mural 12–5pm, exhibition 5pm–12am", () => {
    expect(DAYS[0].events.map((e) => e.time)).toEqual(["12pm–5pm", "5pm–12am"]);
  });

  it("has no cypher", () => {
    expect(JSON.stringify(DAYS)).not.toMatch(/cypher/i);
  });

  it("keeps every day in order: day, sunset, night", () => {
    const order = Object.keys(SLOTS);
    expect(order).toEqual(["day", "sunset", "night"]);
    for (const day of DAYS) {
      const at = day.events.map((e) => order.indexOf(e.slot));
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
    expect(SLOTS.sunset).toBe("Sunset");
  });

  it("is free except the KNOTS X BLEKO party ($10 tickets)", () => {
    const paid = DAYS.flatMap((d) => d.events).filter((e) => e.entry !== "free");
    expect(paid.map((e) => e.title)).toEqual(["KNOTS X BLEKO End of Year Party"]);
    expect(PRICES.bleko).toBe(10);
  });

  it("takes brand stall bookings ($150) at the pop-up only", () => {
    const withStalls = DAYS.flatMap((d) => d.events.filter((e) => e.stalls).map(() => d.date));
    expect(withStalls).toEqual(["2026-12-20"]);
    expect(PRICES.stall).toBe(150);
  });

  it("starts with black placeholder flyers", () => {
    expect(DAYS.every((d) => d.flyer === null)).toBe(true);
  });
});

describe("what's on sale", () => {
  it("waits for the server, and says so if it can't be reached", () => {
    expect(saleState(null, false, "bleko")).toBe("loading");
    expect(saleState(null, true, "stall")).toBe("unavailable");
  });
  it("follows the server, product by product", () => {
    const a = av({ bleko: { price: 10, status: "sold-out", max_per_order: 200 }, stall: { price: 150, status: "closed", max_per_order: 1 } });
    expect(saleState(a, false, "bleko")).toBe("sold-out");
    expect(saleState(a, false, "stall")).toBe("closed");
    expect(saleState(av(), false, "bleko")).toBe("on-sale");
  });
  it("prices from the server, falling back to the known prices", () => {
    expect(priceOf(null, "bleko")).toBe(10);
    expect(priceOf(null, "stall")).toBe(150);
    expect(priceOf(av({ bleko: { price: 12, status: "on-sale", max_per_order: 200 } }), "bleko")).toBe(12);
  });
  it("lets anyone buy any number of tickets, one stall at a time", () => {
    expect(maxPerOrder(null, "bleko")).toBe(200);
    expect(maxPerOrder(null, "stall")).toBe(1);
    expect(maxPerOrder(av(), "bleko")).toBe(200);
  });
  it("never carries a count", () => {
    for (const p of Object.values(av().products)) expect(Object.keys(p ?? {}).sort()).toEqual(["max_per_order", "price", "status"]);
  });
});

describe("bookings kept on this device", () => {
  afterEach(() => localStorage.clear());
  const ticket = { product: "bleko" as const, ref: "KN-1", name: "Sam", email: null, quantity: 2, total: 20, currency: "AUD" };
  it("keeps the newest first and never twice", () => {
    saveBooking(ticket);
    saveBooking({ ...ticket, product: "stall", ref: "KN-2", quantity: 1, total: 150, brand: "Sunday Studio", instagram: "@sundaystudio" });
    const list = saveBooking({ ...ticket, quantity: 3 });
    expect(list.map((b) => [b.ref, b.product, b.quantity])).toEqual([
      ["KN-1", "bleko", 3],
      ["KN-2", "stall", 1],
    ]);
    expect(savedBookings()).toEqual(list);
  });
  it("ignores anything unreadable or not ours", () => {
    localStorage.setItem("knots-3rd-space-bookings", "{not json");
    expect(savedBookings()).toEqual([]);
    localStorage.setItem("knots-3rd-space-bookings", JSON.stringify([{ ref: "KN-9", product: "nye" }, null, { ref: 5 }]));
    expect(savedBookings()).toEqual([]);
  });
});
