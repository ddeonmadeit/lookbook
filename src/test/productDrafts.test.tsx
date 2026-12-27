import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// A stand-in for the Supabase client: records each query's chain of calls, and
// answers them in turn from `db.answers` (anything unanswered: no rows, no error).
const db = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; ops: Array<[string, unknown[]]> }>,
  answers: [] as Array<{ data: unknown; error: unknown }>,
}));
vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const rec = { table, ops: [] as Array<[string, unknown[]]> };
    db.calls.push(rec);
    const chain: Record<string | symbol, unknown> = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            const answer = db.answers.shift() ?? { data: [], error: null };
            return (resolve: (v: unknown) => void) => resolve(answer);
          }
          return (...args: unknown[]) => {
            rec.ops.push([String(prop), args]);
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { supabase: { from, storage: { from: () => ({}) } } };
});
vi.mock("@/stores/settingsStore", () => ({ ensureSettings: async () => ({ productSource: "manual" }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { getStorefront, type ProductRow } from "@/lib/products";
import ProductForm from "@/pages/admin/ProductForm";

const row = (over: Partial<ProductRow> = {}): ProductRow => ({
  id: "p1",
  handle: "reversible-jacket",
  title: "Reversible jacket",
  description: null,
  description_html: null,
  price: 0,
  currency: "AUD",
  images: [{ url: "https://example.com/a.webp", thumb: "https://example.com/a-thumb.webp" }],
  options: [],
  variants: [],
  available: true,
  draft: true,
  sort_order: 0,
  position: 1,
  weight_grams: 0,
  created_at: "2026-12-27T00:00:00Z",
  ...over,
});

beforeEach(() => {
  db.calls.length = 0;
  db.answers.length = 0;
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("draft products on the store", () => {
  it("asks only for products that aren't drafts", async () => {
    db.answers.push({ data: [row({ draft: false, handle: "live-one" })], error: null });
    const { products } = await getStorefront();
    expect(db.calls[0].table).toBe("products");
    expect(db.calls[0].ops).toContainEqual(["eq", ["draft", false]]);
    expect(products.map((p) => p.node.handle)).toEqual(["live-one"]);
  });

  it("still shows the store on a database without drafts yet (no draft column)", async () => {
    db.answers.push({ data: null, error: { message: 'column products.draft does not exist' } });
    db.answers.push({ data: [row({ draft: undefined, handle: "older" })], error: null });
    const { products } = await getStorefront();
    expect(db.calls).toHaveLength(2);
    expect(db.calls[1].ops.some(([op]) => op === "eq")).toBe(false);
    expect(products.map((p) => p.node.handle)).toEqual(["older"]);
  });
});

describe("draft products in the dashboard's editor", () => {
  const saved = () => db.calls.find((c) => c.table === "products" && c.ops.some(([op]) => op === "update" || op === "insert"));
  const payload = () => saved()!.ops.find(([op]) => op === "update" || op === "insert")![1][0] as Record<string, unknown>;

  it("a draft: the switch is on, and it offers Save draft and Publish", () => {
    render(<ProductForm product={row()} nextPosition={1} onSaved={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole("switch", { name: /draft/i }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/Hidden from the store/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("Save draft keeps it a draft, even with no price yet", async () => {
    const onSaved = vi.fn();
    render(<ProductForm product={row()} nextPosition={1} onSaved={onSaved} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(payload().draft).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("Draft saved", expect.anything());
  });

  it("Publish without a price: asks for one, saves nothing", async () => {
    render(<ProductForm product={row()} nextPosition={1} onSaved={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0][0]).toMatch(/price/i);
    expect(saved()).toBeUndefined();
  });

  it("Publish with a price and a photo: it goes on the store", async () => {
    const onSaved = vi.fn();
    render(<ProductForm product={row({ price: 180 })} nextPosition={1} onSaved={onSaved} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(payload().draft).toBe(false);
    expect(toast.success).toHaveBeenCalledWith("Published: it's on the store", undefined);
  });

  it("a live product: Save changes keeps it live; switching Draft on hides it", async () => {
    const onSaved = vi.fn();
    render(<ProductForm product={row({ draft: false, price: 180 })} nextPosition={1} onSaved={onSaved} onCancel={() => {}} />);
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: /draft/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(payload().draft).toBe(true);
  });
});
