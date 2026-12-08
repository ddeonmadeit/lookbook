import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, ChevronDown, ChevronRight, Copy, Download, ExternalLink, Store, Ticket } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ticketCount, ticketRef } from "@/lib/nye";

const LINK = "https://knotsss.com/knots-3rd-space";

/**
 * How many of each there are — the same numbers as in the k3s-tickets function.
 * Only the dashboard knows them; the page never sees a count.
 */
const CAPACITY = { bleko: 200, stall: 10 } as const;
const EVENTS = { bleko: "k3s-2026-bleko", stall: "k3s-2026-stall" } as const;
const NAMES = { bleko: "KNOTS X BLEKO tickets", stall: "pop-up stalls" } as const;
type Product = keyof typeof EVENTS;
// How long a place is held for someone paying (Stripe's 30-minute session, plus slack).
const HOLD_MS = 33 * 60_000;

interface K3sOrder {
  id: string;
  items: Array<{ quantity?: number; brand?: string; instagram?: string }>;
  status: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  total: number;
  created_at: string;
}

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const brandOf = (o: K3sOrder) => o.items[0]?.brand || "";
const instagramOf = (o: K3sOrder) => o.items[0]?.instagram || "";

function downloadCsv(name: string, header: string[], rows: unknown[][]) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const blob = new Blob([[header.join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Copies within the tap (iPhones only allow it then); falls back to showing the text. */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Knots 3rd Space (83 Oxford St, 18–24 Dec): KNOTS X BLEKO tickets with the
 * guest list and check-in, and the brands who've booked a pop-up stall.
 */
const K3sPanel = () => {
  const [orders, setOrders] = useState<Record<Product, K3sOrder[]>>({ bleko: [], stall: [] });
  const [held, setHeld] = useState<Record<Product, number>>({ bleko: 0, stall: 0 });
  const [open, setOpen] = useState<Product | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [switchedOff, setSwitchedOff] = useState<string[] | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    const since = Date.now() - HOLD_MS;
    const next = { bleko: [] as K3sOrder[], stall: [] as K3sOrder[] };
    const holding = { bleko: 0, stall: 0 };
    for (const product of Object.keys(EVENTS) as Product[]) {
      const { data, error } = await supabase
        .from("orders")
        .select("id,items,status,customer_name,customer_email,customer_phone,total,created_at")
        .contains("items", JSON.stringify([{ kind: "ticket", event: EVENTS[product] }]))
        .in("status", ["paid", "fulfilled", "refunded", "pending"])
        .order("created_at", { ascending: false });
      if (error) continue;
      const rows = (data as unknown as K3sOrder[]) ?? [];
      // Places held right now by people part-way through paying.
      holding[product] = rows.filter((o) => o.status === "pending" && Date.parse(o.created_at) > since).reduce((n, o) => n + ticketCount(o), 0);
      next[product] = rows.filter((o) => o.status !== "pending");
    }
    setOrders(next);
    setHeld(holding);
  }, []);

  useEffect(() => {
    load();
    supabase.functions
      .invoke("k3s-tickets", { body: { action: "availability" } })
      .then(({ data, error }) => setReachable(!error && Boolean((data as { products?: unknown } | null)?.products)))
      .catch(() => setReachable(false));
    // The owner's sold-out switches (public/knots-3rd-space/controls.json, published with the site).
    fetch(`/knots-3rd-space/controls.json?t=${Date.now()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((c: { sold_out?: string[]; all_sold_out?: boolean } | null) => {
        if (!c) return setSwitchedOff([]);
        setSwitchedOff(c.all_sold_out ? ["bleko", "stall"] : (c.sold_out ?? []).filter((id) => id in EVENTS));
      })
      .catch(() => setSwitchedOff(null));
  }, [load]);

  const valid = (p: Product) => orders[p].filter((o) => o.status !== "refunded");
  const count = (p: Product) => valid(p).reduce((n, o) => n + ticketCount(o), 0);
  const taken = (p: Product) => valid(p).reduce((n, o) => n + (Number(o.total) || 0), 0);
  const inside = valid("bleko").filter((o) => o.status === "fulfilled").reduce((n, o) => n + ticketCount(o), 0);

  const shown = useMemo(() => {
    if (!open) return [];
    const q = search.trim().toLowerCase();
    const list = [...orders[open]].sort((a, b) =>
      open === "stall" ? brandOf(a).localeCompare(brandOf(b)) : (a.customer_name || "").localeCompare(b.customer_name || ""),
    );
    if (!q) return list;
    return list.filter((o) =>
      [o.customer_name, o.customer_email, o.customer_phone, ticketRef(o.id), brandOf(o), instagramOf(o)].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [orders, open, search]);

  const toggleIn = async (o: K3sOrder) => {
    const next = o.status === "fulfilled" ? "paid" : "fulfilled";
    setBusy(o.id);
    setOrders((all) => ({ ...all, bleko: all.bleko.map((x) => (x.id === o.id ? { ...x, status: next } : x)) }));
    const { error } = await supabase.from("orders").update({ status: next }).eq("id", o.id);
    setBusy(null);
    if (error) {
      setOrders((all) => ({ ...all, bleko: all.bleko.map((x) => (x.id === o.id ? { ...x, status: o.status } : x)) }));
      toast.error("Couldn't update", { description: error.message });
    }
  };

  const exportCsv = () => {
    if (open === "stall") {
      downloadCsv(
        "knots-3rd-space-stalls.csv",
        ["brand", "instagram", "contact", "email", "phone", "ref", "status", "paid"],
        shown.map((o) => [brandOf(o), instagramOf(o), o.customer_name, o.customer_email, o.customer_phone, ticketRef(o.id), o.status, Number(o.total).toFixed(2)]),
      );
    } else {
      downloadCsv(
        "knots-x-bleko-guest-list.csv",
        ["name", "email", "phone", "tickets", "ref", "status", "paid"],
        shown.map((o) => [o.customer_name, o.customer_email, o.customer_phone, ticketCount(o), ticketRef(o.id), o.status, Number(o.total).toFixed(2)]),
      );
    }
  };

  const label = "font-body text-[10px] uppercase tracking-[0.12em] text-muted-foreground";
  const stat = (name: string, value: React.ReactNode) => (
    <div className="border border-border rounded-md p-2.5">
      <p className={label}>{name}</p>
      <p className="font-body text-[15px] mt-0.5">{value}</p>
    </div>
  );
  const bar = (p: Product) => (
    <div>
      <div className="flex justify-between font-body text-[11px]">
        <span>{p === "stall" ? "Stalls" : "Tickets"}</span>
        <span className="text-muted-foreground">
          {count(p)} / {CAPACITY[p]}
          {count(p) >= CAPACITY[p] ? (p === "stall" ? " · fully booked" : " · sold out") : switchedOff?.includes(p) ? " · marked sold out" : ""}
        </span>
      </div>
      <div className="h-1.5 mt-1 rounded-full bg-muted overflow-hidden" aria-hidden>
        <div className="h-full bg-foreground transition-all" style={{ width: `${Math.min(100, (count(p) / CAPACITY[p]) * 100)}%` }} />
      </div>
      {held[p] > 0 && (
        <p className="font-body text-[11px] text-muted-foreground mt-1">
          {held[p]} held by {p === "stall" ? "brands" : "people"} paying right now.
        </p>
      )}
    </div>
  );
  const listToggle = (p: Product, text: string) => (
    <button
      type="button"
      onClick={() => {
        setOpen((v) => (v === p ? null : p));
        setSearch("");
      }}
      aria-expanded={open === p}
      className="w-full flex items-center gap-1.5 font-body text-[12px] py-1.5"
    >
      {open === p ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
      {text}
    </button>
  );

  const list = open && (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={open === "stall" ? "Search brand, name, email, ref…" : "Search name, email, ref…"}
          className="h-9 max-sm:h-11 flex-1 min-w-0 text-[12px] max-sm:text-[15px]"
        />
        <Button
          size="sm"
          variant="outline"
          onClick={exportCsv}
          disabled={shown.length === 0}
          className="h-9 max-sm:h-11 max-sm:w-11 max-sm:p-0"
          aria-label={open === "stall" ? "Export stall bookings" : "Export guest list"}
        >
          <Download className="w-4 h-4" />
        </Button>
      </div>
      {shown.length === 0 ? (
        <p className="font-body text-[12px] text-muted-foreground py-4 text-center">
          {orders[open].length === 0 ? (open === "stall" ? "No stalls booked yet." : "No tickets sold yet.") : "Nobody matches that search."}
        </p>
      ) : (
        <ul className="-mx-4 sm:mx-0 border-y sm:border sm:rounded-md border-border divide-y divide-border">
          {shown.map((o) => {
            const refunded = o.status === "refunded";
            if (open === "stall") {
              const ig = instagramOf(o);
              return (
                <li key={o.id} className="px-4 py-2.5">
                  <p className={`font-body text-[13px] truncate ${refunded ? "line-through text-muted-foreground" : ""}`}>
                    {brandOf(o) || "(no brand name)"}
                    {ig && (
                      <a
                        href={`https://instagram.com/${ig.replace(/^@/, "")}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-muted-foreground underline underline-offset-2 ml-1.5"
                      >
                        {ig}
                      </a>
                    )}
                  </p>
                  <p className="font-body text-[11px] text-muted-foreground truncate">
                    <span className="font-mono">{ticketRef(o.id)}</span> · {o.customer_name} ·{" "}
                    <a href={`mailto:${o.customer_email}`} className="underline underline-offset-2">
                      {o.customer_email}
                    </a>
                    {o.customer_phone && (
                      <>
                        {" · "}
                        <a href={`tel:${o.customer_phone}`} className="underline underline-offset-2">
                          {o.customer_phone}
                        </a>
                      </>
                    )}
                    {refunded ? " · refunded" : ""}
                  </p>
                </li>
              );
            }
            const inDoor = o.status === "fulfilled";
            return (
              <li key={o.id} className="px-4 py-2.5 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className={`font-body text-[13px] truncate ${refunded ? "line-through text-muted-foreground" : ""}`}>
                    {o.customer_name} <span className="text-muted-foreground">× {ticketCount(o)}</span>
                  </p>
                  <p className="font-body text-[11px] text-muted-foreground truncate">
                    <span className="font-mono">{ticketRef(o.id)}</span> · {o.customer_email}
                    {refunded ? " · refunded" : ""}
                  </p>
                </div>
                {!refunded && (
                  <Button
                    size="sm"
                    variant={inDoor ? "default" : "outline"}
                    onClick={() => toggleIn(o)}
                    disabled={busy === o.id}
                    className="h-9 max-sm:h-10 flex-shrink-0"
                    aria-pressed={inDoor}
                  >
                    {inDoor ? <Check className="w-4 h-4 mr-1" /> : null}
                    {inDoor ? "In" : "Check in"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <section className="border border-border rounded-md p-4 space-y-3" aria-label="Knots 3rd Space">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-body text-[13px] font-medium flex items-center gap-1.5">
            <Store className="w-4 h-4" /> Knots 3rd Space
          </p>
          <p className="font-body text-[11px] text-muted-foreground mt-0.5">83 Oxford St · 18–24 Dec · public page, searchable.</p>
        </div>
        <div className="flex gap-2 flex-shrink-0">
          <Button
            size="sm"
            variant="outline"
            className="h-9 max-sm:h-10"
            onClick={async () => {
              if (await copyText(LINK)) toast.success("Link copied", { description: LINK });
              else toast(LINK);
            }}
          >
            <Copy className="w-4 h-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Copy link</span>
            <span className="sr-only sm:hidden">Copy link</span>
          </Button>
          <Button size="sm" variant="outline" asChild className="h-9 max-sm:h-10">
            <a href="/knots-3rd-space" target="_blank" rel="noopener noreferrer" aria-label="Open the Knots 3rd Space page">
              <ExternalLink className="w-4 h-4" />
            </a>
          </Button>
        </div>
      </div>

      {reachable === false && (
        <p className="font-body text-[11px] text-muted-foreground">
          Ticket and stall sales aren't switched on yet (the k3s-tickets function isn't deployed).
        </p>
      )}

      <p className="font-body text-[12px] font-medium flex items-center gap-1.5 pt-1">
        <Ticket className="w-3.5 h-3.5" /> KNOTS X BLEKO · Sat 19 Dec, night
      </p>
      <div className="grid grid-cols-3 gap-2">
        {stat("Sold", (
          <>
            {count("bleko")}
            <span className="text-muted-foreground text-[12px]"> / {CAPACITY.bleko}</span>
          </>
        ))}
        {stat("Taken", money(taken("bleko")))}
        {stat("Checked in", inside)}
      </div>
      {bar("bleko")}
      {listToggle("bleko", `Guest list (${valid("bleko").length} order${valid("bleko").length === 1 ? "" : "s"})`)}
      {open === "bleko" && list}

      <p className="font-body text-[12px] font-medium flex items-center gap-1.5 pt-2 border-t border-border">
        <Store className="w-3.5 h-3.5" /> Pop-up stalls · Sun 20 Dec
      </p>
      <div className="grid grid-cols-2 gap-2">
        {stat("Booked", (
          <>
            {count("stall")}
            <span className="text-muted-foreground text-[12px]"> / {CAPACITY.stall}</span>
          </>
        ))}
        {stat("Taken", money(taken("stall")))}
      </div>
      {bar("stall")}
      {listToggle("stall", `Brands (${valid("stall").length})`)}
      {open === "stall" && list}

      {switchedOff && (
        <p className="font-body text-[11px] text-muted-foreground">
          {switchedOff.length
            ? `Marked sold out by you: ${switchedOff.map((p) => NAMES[p as Product]).join(", ")}. `
            : ""}
          Ask Claude to mark tickets or stalls sold out, or put them back on sale.
        </p>
      )}
    </section>
  );
};

export default K3sPanel;
