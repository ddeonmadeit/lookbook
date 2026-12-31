import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// Fictional data only: what the dashboard's NYE panel reads, as Supabase would answer.
const ticket = (tier: string, price: number, quantity: number) => ({
  kind: "ticket",
  event: "nye-2026",
  tier,
  title: "KNOTS NYE",
  price: String(price),
  quantity,
});
const order = (id: string, name: string, items: ReturnType<typeof ticket>[], status = "paid") => ({
  id,
  items,
  status,
  customer_name: name,
  customer_email: "test@example.com",
  customer_phone: "0400000000",
  subtotal: items.reduce((n, it) => n + Number(it.price) * it.quantity, 0),
  total: items.reduce((n, it) => n + Number(it.price) * it.quantity, 0),
  currency: "AUD",
  created_at: "2026-12-31T05:00:00Z",
  notes: "NYE ticket",
});
const TABLES: Record<string, unknown[]> = {
  orders: [
    order("00000000-0000-4000-8000-000000000001", "Test Person One", [ticket("first", 20, 2)]),
    order("00000000-0000-4000-8000-000000000002", "Test Person Two", [ticket("third", 90, 1)]),
    order("00000000-0000-4000-8000-000000000003", "Test Person Three", [ticket("link-40", 40, 1)]),
    order("00000000-0000-4000-8000-000000000004", "Test Person Four", [ticket("link-20", 20, 2)]),
  ],
  event_rsvps: [{ id: "00000000-0000-4000-8000-000000000009", name: "Test Guest", phone: "0400000001", instagram: null, created_at: "2026-12-31T04:00:00Z", checked_in_at: null }],
  guest_list_links: [
    { event: "nye-2026-guests", code: "FictionalGuestCodeFictional12345", max_guests: 40 },
    { event: "nye-2026-link-40", code: "FictionalFortyCodeFictional12345", max_guests: 3 },
    { event: "nye-2026-link-20", code: "FictionalTwentyCodeFictional1234", max_guests: 5 },
  ],
};

const supabase = vi.hoisted(() => {
  const builder = (table: string) => {
    const result = () => Promise.resolve({ data: TABLES[table] ?? [], error: null });
    const b: Record<string, unknown> = {};
    for (const m of ["select", "contains", "in", "eq", "order", "update", "delete"]) b[m] = () => b;
    b.maybeSingle = () => Promise.resolve({ data: (TABLES[table] ?? [])[0] ?? null, error: null });
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => result().then(ok, bad);
    return b;
  };
  const availability = {
    version: 13,
    price: 90,
    current: null,
    sold_out: true,
    currency: "AUD",
    max_per_order: 116,
    on_sale: true,
    tiers: [
      { id: "early", name: "First release", price: 10, status: "sold-out" },
      { id: "first", name: "Second release", price: 20, status: "sold-out" },
      { id: "second", name: "Third release", price: 40, status: "sold-out" },
      { id: "third", name: "Fourth release", price: 90, status: "sold-out" },
    ],
  };
  return {
    from: (table: string) => builder(table),
    functions: {
      invoke: (_name: string, { body }: { body: { action: string } }) =>
        Promise.resolve({ data: body.action === "wallets" ? { domains: [] } : availability, error: null }),
    },
  };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase }));

import NyeTicketsPanel from "@/pages/admin/NyeTicketsPanel";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ sold_out: ["early", "first", "second", "third"], all_sold_out: false }), {
          headers: { "content-type": "application/json" },
        }),
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the NYE panel with the secret ticket links", () => {
  it("shows each link with what it has sold, counts their tickets in the fourth release, and names them in the door list", async () => {
    render(<NyeTicketsPanel />);
    expect(await screen.findByText("$40 link")).toBeInTheDocument();
    expect(screen.getByText("$20 link")).toBeInTheDocument();
    // Sold through each link, out of its size.
    const sold = screen.getAllByText("Sold through it").map((el) => el.nextElementSibling?.textContent);
    expect(sold).toEqual(["1 / 3", "2 / 5"]);
    // The fourth release: its own ticket and the links' three, out of its 41 places.
    expect(screen.getByText(/4 \/ 41 \(3 through the secret links\)/)).toBeInTheDocument();
    // Every public release switched off.
    await waitFor(() =>
      expect(screen.getByText(/Marked sold out by you: First release, Second release, Third release, Fourth release\./)).toBeInTheDocument(),
    );
    // The door list names link tickets apart from the public releases.
    fireEvent.click(screen.getByRole("button", { name: /Guest list \(/ }));
    expect(await screen.findByText(/1 × Third release \(\$40 link\)/)).toBeInTheDocument();
    expect(screen.getByText(/2 × Second release \(\$20 link\)/)).toBeInTheDocument();
    // A public $20 order still reads as the second release, without the link's name.
    expect(document.body.textContent).toMatch(/2 × Second release(?! \(\$20 link\))/);
  });
});
