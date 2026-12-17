import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, ChevronDown, ChevronRight, Copy, Download, ExternalLink, ListChecks, Mic, Store, Ticket, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ticketCount, ticketRef } from "@/lib/nye";

const LINK = "https://knotsss.com/knots-3rd-space";
/** Straight to the BLEKO night's RSVP (the page opens on its card). */
const BLEKO_LINK = "https://knotsss.com/bleko";

/**
 * The same numbers as in the k3s-tickets function. Only the dashboard knows
 * them; the page never sees a count.
 */
const STALLS = 10;
const BLEKO = "k3s-2026-bleko";
const ATLANTIS = "k3s-2026-atlantis";
const OPINIONS = "k3s-2026-opinions";

/** The free RSVP lists: the BLEKO night's, and the atlantisonajetski listening party's. */
type RsvpList = "bleko" | "atlantis";
const RSVP_LISTS: Record<RsvpList, { event: string; name: string; file: string; download: string }> = {
  bleko: { event: BLEKO, name: "BLEKO", file: "knots-3rd-space-bleko-rsvps.csv", download: "Download the BLEKO guest list" },
  atlantis: { event: ATLANTIS, name: "listening party", file: "knots-3rd-space-listening-party-rsvps.csv", download: "Download the listening party guest list" },
};
const STALL_EVENT = "k3s-2026-stall";
// How long a place is held for someone paying (Stripe's 30-minute session, plus slack).
const HOLD_MS = 33 * 60_000;

/** What's sold as tickets: the art exhibition, the BLEKO night once its guest list closes, and Unpopular Opinions Night. */
type TicketKind = "art" | "bleko-tickets" | "opinions";
const TICKET_KINDS: TicketKind[] = ["art", "bleko-tickets", "opinions"];
const TICKET_SALES: Record<
  TicketKind,
  { event: string; title: string; when: string; size: number | null; file: string; download: string; off: string; link?: string }
> = {
  art: {
    event: "k3s-2026-art",
    title: "Paint & Sip Art Exhibition · tickets",
    when: "Fri 18 Dec, 12pm–8pm · $10, one ticket covers the art exhibition and the paint & sip",
    size: 200,
    file: "knots-3rd-space-art-exhibition-tickets.csv",
    download: "Download the art exhibition ticket list",
    off: "art exhibition ticket sales",
  },
  "bleko-tickets": {
    event: "k3s-2026-bleko-tickets",
    title: "BLEKO Takeover · tickets",
    when: "Sat 19 Dec · $15, on sale 4pm–2am",
    size: null,
    file: "knots-3rd-space-bleko-tickets.csv",
    download: "Download the BLEKO ticket list",
    off: "BLEKO ticket sales",
  },
  opinions: {
    event: OPINIONS,
    title: "Unpopular Opinions Night · tickets",
    when: "Sun 20 Dec, 6pm–12am · $9 online until 6pm, then $15 at the door",
    size: null,
    file: "knots-3rd-space-unpopular-opinions-tickets.csv",
    download: "Download the Unpopular Opinions ticket list",
    off: "Unpopular Opinions ticket sales",
    // Its short link, straight to the night on the page.
    link: "https://knotsss.com/opinions",
  },
};
const noTickets = (): Record<TicketKind, Order[]> => ({ art: [], "bleko-tickets": [], opinions: [] });

type List = TicketKind | RsvpList | "stall" | "presenters";
/** The switches in public/knots-3rd-space/controls.json, in the order they're listed. */
const SWITCHES = ["art", "atlantis", "bleko", "bleko-tickets", "stall", "opinions", "opinions-presenters"];
const SWITCH_NAMES: Record<string, string> = {
  art: TICKET_SALES.art.off,
  atlantis: "new listening party RSVPs",
  bleko: "new BLEKO RSVPs",
  "bleko-tickets": TICKET_SALES["bleko-tickets"].off,
  stall: "stall bookings",
  opinions: TICKET_SALES.opinions.off,
  "opinions-presenters": "presenter applications",
};

/** Someone who's applied to present at Unpopular Opinions Night. */
interface Application {
  id: string;
  name: string;
  phone: string;
  instagram: string | null;
  topic: string;
  slideshow: boolean;
  created_at: string;
}

interface Rsvp {
  id: string;
  event: string;
  name: string;
  /** International form, e.g. +61412345678. */
  phone: string;
  instagram: string | null;
  created_at: string;
  checked_in_at: string | null;
}

interface Order {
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
const brandOf = (o: Order) => o.items[0]?.brand || "";
const instagramOf = (o: Order) => o.items[0]?.instagram || "";
/**
 * A number as people read it here: +61412345678 → "0412 345 678",
 * +61298765432 → "02 9876 5432"; other countries as stored. (Also how it goes
 * in the CSV: spreadsheets keep it as text, leading 0 and all.)
 */
const localPhone = (p: string) => {
  const mobile = /^\+614(\d{2})(\d{3})(\d{3})$/.exec(p);
  if (mobile) return `04${mobile[1]} ${mobile[2]} ${mobile[3]}`;
  const land = /^\+61([2378])(\d{4})(\d{4})$/.exec(p);
  return land ? `0${land[1]} ${land[2]} ${land[3]}` : p;
};

/** Whether a number matches digits typed in the search, however they were typed ("0412 345", "+61 412"). */
const phoneMatches = (p: string, typed: string) => {
  const want = typed.replace(/\D/g, "");
  if (want.length < 3) return false;
  const have = p.replace(/\D/g, "");
  return have.includes(want) || (want.startsWith("0") && have.includes("61" + want.slice(1)));
};

/** Sydney time, e.g. "10 Dec, 4:05 pm". */
const sydney = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";

function downloadCsv(name: string, header: string[], rows: unknown[][]) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  // A BOM, so Excel reads names with accents properly.
  const blob = new Blob(["﻿" + [header.join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n")], { type: "text/csv;charset=utf-8" });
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

const igLink = (handle: string) => (
  <a
    href={`https://instagram.com/${handle.replace(/^@/, "")}`}
    target="_blank"
    rel="noopener noreferrer"
    className="text-muted-foreground underline underline-offset-2 ml-1.5"
  >
    {handle}
  </a>
);

/**
 * Knots 3rd Space (83 Oxford St, 18–24 Dec): who's bought tickets for the
 * art exhibition, the RSVP list for the BLEKO Takeover (free until the list
 * closes at 4pm on the day) and who's bought a BLEKO ticket after that, each
 * with check-in at the door and a download, and the brands who've booked a
 * stall at the Local Brands Market.
 */
const K3sPanel = () => {
  // Both RSVP lists' people (each row says which).
  const [allRsvps, setRsvps] = useState<Rsvp[]>([]);
  const [apps, setApps] = useState<Application[]>([]);
  const [stalls, setStalls] = useState<Order[]>([]);
  const [heldStalls, setHeldStalls] = useState(0);
  const [tickets, setTickets] = useState(noTickets);
  const [heldTickets, setHeldTickets] = useState<Record<TicketKind, number>>({ art: 0, "bleko-tickets": 0, opinions: 0 });
  const [open, setOpen] = useState<List | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [switchedOff, setSwitchedOff] = useState<string[] | null>(null);
  const [reachable, setReachable] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    const ordersFor = (event: string) =>
      supabase
        .from("orders")
        .select("id,items,status,customer_name,customer_email,customer_phone,total,created_at")
        .contains("items", JSON.stringify([{ kind: "ticket", event }]))
        .in("status", ["paid", "fulfilled", "refunded", "pending"])
        .order("created_at", { ascending: false });
    const [list, applications, stallRows, ...ticketRows] = await Promise.all([
      supabase
        .from("event_rsvps")
        .select("id,event,name,phone,instagram,created_at,checked_in_at")
        .in("event", [BLEKO, ATLANTIS])
        .order("created_at"),
      supabase.from("presenter_applications").select("id,name,phone,instagram,topic,slideshow,created_at").eq("event", OPINIONS).order("created_at"),
      ordersFor(STALL_EVENT),
      ...TICKET_KINDS.map((kind) => ordersFor(TICKET_SALES[kind].event)),
    ]);
    if (!list.error) setRsvps((list.data as Rsvp[]) ?? []);
    if (!applications.error) setApps((applications.data as Application[]) ?? []);
    const since = Date.now() - HOLD_MS;
    // Held right now by people part-way through paying.
    const heldNow = (rows: Order[]) =>
      rows.filter((o) => o.status === "pending" && Date.parse(o.created_at) > since).reduce((n, o) => n + ticketCount(o), 0);
    if (!stallRows.error) {
      const rows = (stallRows.data as unknown as Order[]) ?? [];
      setHeldStalls(heldNow(rows));
      setStalls(rows.filter((o) => o.status !== "pending"));
    }
    TICKET_KINDS.forEach((kind, i) => {
      if (ticketRows[i].error) return;
      const rows = (ticketRows[i].data as unknown as Order[]) ?? [];
      setHeldTickets((all) => ({ ...all, [kind]: heldNow(rows) }));
      setTickets((all) => ({ ...all, [kind]: rows.filter((o) => o.status !== "pending") }));
    });
  }, []);

  useEffect(() => {
    load();
    // Kept current while it's open, so the door list picks up late RSVPs.
    const id = setInterval(() => document.visibilityState === "visible" && load(), 30_000);
    supabase.functions
      .invoke("k3s-tickets", { body: { action: "availability" } })
      .then(({ data, error }) => {
        const d = data as { rsvp?: unknown; products?: Partial<Record<TicketKind, unknown>> } | null;
        setReachable(!error && Boolean(d?.rsvp) && TICKET_KINDS.every((kind) => Boolean(d?.products?.[kind])));
      })
      .catch(() => setReachable(false));
    // The owner's switches (public/knots-3rd-space/controls.json, published with the site).
    fetch(`/knots-3rd-space/controls.json?t=${Date.now()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((c: { sold_out?: string[]; all_sold_out?: boolean } | null) => {
        if (!c) return setSwitchedOff([]);
        setSwitchedOff(c.all_sold_out ? SWITCHES : SWITCHES.filter((id) => (c.sold_out ?? []).includes(id)));
      })
      .catch(() => setSwitchedOff(null));
    return () => clearInterval(id);
  }, [load]);

  const validStalls = stalls.filter((o) => o.status !== "refunded");
  const stallCount = validStalls.reduce((n, o) => n + ticketCount(o), 0);
  const stallTaken = validStalls.reduce((n, o) => n + (Number(o.total) || 0), 0);
  const rsvpsOf = (id: RsvpList) => allRsvps.filter((r) => r.event === RSVP_LISTS[id].event);
  const rsvps = rsvpsOf("bleko");
  const inside = rsvps.filter((r) => r.checked_in_at).length;
  const sales = (kind: TicketKind) => {
    const valid = tickets[kind].filter((o) => o.status !== "refunded");
    return {
      valid,
      sold: valid.reduce((n, o) => n + ticketCount(o), 0),
      taken: valid.reduce((n, o) => n + (Number(o.total) || 0), 0),
      in: valid.filter((o) => o.status === "fulfilled").reduce((n, o) => n + ticketCount(o), 0),
    };
  };

  // Only one list is open at a time, so the search is that list's.
  const openKind = TICKET_KINDS.find((kind) => kind === open) ?? null;
  const shownTickets = useMemo(() => {
    if (!openKind) return [];
    const q = search.trim().toLowerCase();
    const list = [...tickets[openKind]].sort((a, b) => a.customer_name.localeCompare(b.customer_name));
    return q ? list.filter((o) => [o.customer_name, o.customer_email, ticketRef(o.id)].some((v) => v?.toLowerCase().includes(q))) : list;
  }, [tickets, openKind, search]);

  const openList: RsvpList | null = open === "bleko" || open === "atlantis" ? open : null;
  const shownRsvps = useMemo(() => {
    if (!openList) return [];
    const q = search.trim().toLowerCase();
    const list = allRsvps.filter((r) => r.event === RSVP_LISTS[openList].event).sort((a, b) => a.name.localeCompare(b.name));
    return q
      ? list.filter((r) => [r.name, r.instagram, ticketRef(r.id)].some((v) => v?.toLowerCase().includes(q)) || phoneMatches(r.phone, q))
      : list;
  }, [allRsvps, openList, search]);

  const shownApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [...apps].sort((a, b) => a.name.localeCompare(b.name));
    return q
      ? list.filter((a) => [a.name, a.instagram, a.topic, ticketRef(a.id)].some((v) => v?.toLowerCase().includes(q)) || phoneMatches(a.phone, q))
      : list;
  }, [apps, search]);

  const shownStalls = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [...stalls].sort((a, b) => brandOf(a).localeCompare(brandOf(b)));
    return q
      ? list.filter((o) =>
          [o.customer_name, o.customer_email, o.customer_phone, ticketRef(o.id), brandOf(o), instagramOf(o)].some((v) => v?.toLowerCase().includes(q)),
        )
      : list;
  }, [stalls, search]);

  /** At the door: in (the order's marked fulfilled, as for NYE), or tap again to undo. */
  const toggleTicket = async (kind: TicketKind, o: Order) => {
    const next = o.status === "fulfilled" ? "paid" : "fulfilled";
    const mark = (status: string) =>
      setTickets((all) => ({ ...all, [kind]: all[kind].map((x) => (x.id === o.id ? { ...x, status } : x)) }));
    setBusy(o.id);
    mark(next);
    const { error } = await supabase.from("orders").update({ status: next }).eq("id", o.id);
    setBusy(null);
    if (error) {
      mark(o.status);
      toast.error("Couldn't update", { description: error.message });
    }
  };

  const toggleIn = async (r: Rsvp) => {
    const next = r.checked_in_at ? null : new Date().toISOString();
    setBusy(r.id);
    setRsvps((all) => all.map((x) => (x.id === r.id ? { ...x, checked_in_at: next } : x)));
    const { error } = await supabase.from("event_rsvps").update({ checked_in_at: next }).eq("id", r.id);
    setBusy(null);
    if (error) {
      setRsvps((all) => all.map((x) => (x.id === r.id ? { ...x, checked_in_at: r.checked_in_at } : x)));
      toast.error("Couldn't update", { description: error.message });
    }
  };

  const remove = async (r: Rsvp) => {
    const listName = r.event === ATLANTIS ? RSVP_LISTS.atlantis.name : RSVP_LISTS.bleko.name;
    if (!window.confirm(`Take ${r.name} off the ${listName} guest list?`)) return;
    setBusy(r.id);
    const { error } = await supabase.from("event_rsvps").delete().eq("id", r.id);
    setBusy(null);
    if (error) return toast.error("Couldn't remove", { description: error.message });
    setRsvps((all) => all.filter((x) => x.id !== r.id));
    toast.success(`${r.name} is off the list`);
  };

  /** Everyone with a ticket, A–Z, whatever's typed in the search. */
  const exportTickets = (kind: TicketKind) =>
    downloadCsv(
      TICKET_SALES[kind].file,
      ["name", "email", "tickets", "ref", "status", "paid"],
      [...tickets[kind]]
        .sort((a, b) => a.customer_name.localeCompare(b.customer_name))
        .map((o) => [o.customer_name, o.customer_email, ticketCount(o), ticketRef(o.id), o.status === "fulfilled" ? "checked in" : o.status, Number(o.total).toFixed(2)]),
    );

  /** The whole list, whatever's typed in the search. */
  const exportRsvps = (id: RsvpList) =>
    downloadCsv(
      RSVP_LISTS[id].file,
      ["name", "phone", "instagram", "ref", "rsvp'd (Sydney time)", "checked in (Sydney time)"],
      rsvpsOf(id)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((r) => [r.name, localPhone(r.phone), r.instagram ?? "", ticketRef(r.id), sydney(r.created_at), sydney(r.checked_in_at)]),
    );

  const exportApps = () =>
    downloadCsv(
      "knots-3rd-space-unpopular-opinions-presenters.csv",
      ["name", "phone", "instagram", "topic", "slideshow", "ref", "applied (Sydney time)"],
      [...apps]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((a) => [a.name, localPhone(a.phone), a.instagram ?? "", a.topic, a.slideshow ? "yes" : "no", ticketRef(a.id), sydney(a.created_at)]),
    );

  const exportStalls = () =>
    downloadCsv(
      "knots-3rd-space-stalls.csv",
      ["brand", "instagram", "contact", "email", "phone", "ref", "status", "paid"],
      shownStalls.map((o) => [brandOf(o), instagramOf(o), o.customer_name, o.customer_email, o.customer_phone, ticketRef(o.id), o.status, Number(o.total).toFixed(2)]),
    );

  const label = "font-body text-[10px] uppercase tracking-[0.12em] text-muted-foreground";
  const stat = (name: string, value: React.ReactNode) => (
    <div className="border border-border rounded-md p-2.5">
      <p className={label}>{name}</p>
      <p className="font-body text-[15px] mt-0.5">{value}</p>
    </div>
  );
  const bar = (name: string, count: number, size: number, full: string, off: boolean, note?: string) => (
    <div>
      <div className="flex justify-between font-body text-[11px]">
        <span>{name}</span>
        <span className="text-muted-foreground">
          {count} / {size}
          {count >= size ? ` · ${full}` : off ? ` · marked ${full} by you` : ""}
        </span>
      </div>
      <div className="h-1.5 mt-1 rounded-full bg-muted overflow-hidden" aria-hidden>
        <div className="h-full bg-foreground transition-all" style={{ width: `${Math.min(100, (count / size) * 100)}%` }} />
      </div>
      {note && <p className="font-body text-[11px] text-muted-foreground mt-1">{note}</p>}
    </div>
  );
  const listToggle = (which: List, text: string) => (
    <button
      type="button"
      onClick={() => {
        setOpen((v) => (v === which ? null : which));
        setSearch("");
      }}
      aria-expanded={open === which}
      className="w-full flex items-center gap-1.5 font-body text-[12px] py-1.5"
    >
      {open === which ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
      {text}
    </button>
  );
  const searchBox = (placeholder: string, extra?: React.ReactNode) => (
    <div className="flex gap-2">
      <Input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={placeholder}
        className="h-9 max-sm:h-11 flex-1 min-w-0 text-[12px] max-sm:text-[15px]"
      />
      {extra}
    </div>
  );
  const empty = (text: string) => <p className="font-body text-[12px] text-muted-foreground py-4 text-center">{text}</p>;

  const ticketList = (kind: TicketKind) => (
    <div className="space-y-2">
      {searchBox("Search name, email, ref…")}
      {shownTickets.length === 0 ? (
        empty(tickets[kind].length === 0 ? "No tickets sold yet." : "Nobody matches that search.")
      ) : (
        <ul className="-mx-4 sm:mx-0 border-y sm:border sm:rounded-md border-border divide-y divide-border">
          {shownTickets.map((o) => {
            const inDoor = o.status === "fulfilled";
            const refunded = o.status === "refunded";
            return (
              <li key={o.id} className="px-4 py-2.5 flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className={`font-body text-[13px] truncate ${refunded ? "line-through text-muted-foreground" : ""}`}>
                    {o.customer_name} <span className="text-muted-foreground">× {ticketCount(o)}</span>
                  </p>
                  <p className="font-body text-[11px] text-muted-foreground truncate">
                    <span className="font-mono">{ticketRef(o.id)}</span> ·{" "}
                    <a href={`mailto:${o.customer_email}`} className="underline underline-offset-2">
                      {o.customer_email}
                    </a>
                    {refunded ? " · refunded" : ""}
                  </p>
                </div>
                {!refunded && (
                  <Button
                    size="sm"
                    variant={inDoor ? "default" : "outline"}
                    onClick={() => toggleTicket(kind, o)}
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

  /** Sales so far, a bar where there's a cap, and the list of who's bought, with check-in. */
  const ticketSection = (kind: TicketKind, top: string) => {
    const t = TICKET_SALES[kind];
    const s = sales(kind);
    const held = heldTickets[kind] > 0 ? `${heldTickets[kind]} held by people paying right now.` : undefined;
    return (
      <>
        <div className={`flex items-start justify-between gap-3 ${top}`}>
          <div className="min-w-0">
            <p className="font-body text-[12px] font-medium flex items-center gap-1.5">
              <Ticket className="w-3.5 h-3.5 flex-shrink-0" /> {t.title}
            </p>
            <p className="font-body text-[11px] text-muted-foreground mt-0.5">{t.when}</p>
            {t.link && (
              <button
                type="button"
                onClick={async () => {
                  if (await copyText(t.link!)) toast.success("Link copied", { description: t.link });
                  else toast(t.link!);
                }}
                className="mt-1 inline-flex items-center gap-1 font-body text-[11px] text-muted-foreground underline underline-offset-2 max-sm:py-1.5"
                aria-label={`Copy the ${t.title.replace(" · tickets", "")} link`}
              >
                <Copy className="w-3 h-3 flex-shrink-0" />
                {t.link.replace("https://", "")}
              </button>
            )}
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => exportTickets(kind)}
            disabled={tickets[kind].length === 0}
            className="h-9 max-sm:h-10 flex-shrink-0"
            aria-label={t.download}
          >
            <Download className="w-4 h-4 mr-1.5" />
            Download list
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {stat(
            "Sold",
            t.size === null ? (
              s.sold
            ) : (
              <>
                {s.sold}
                <span className="text-muted-foreground text-[12px]"> / {t.size}</span>
              </>
            ),
          )}
          {stat("Taken", money(s.taken))}
          {stat("Checked in", s.in)}
        </div>
        {t.size !== null
          ? bar("Tickets", s.sold, t.size, "sold out", Boolean(switchedOff?.includes(kind)), held)
          : held && <p className="font-body text-[11px] text-muted-foreground">{held}</p>}
        {listToggle(kind, `Ticket holders (${s.valid.length})`)}
        {open === kind && ticketList(kind)}
      </>
    );
  };

  const guestList = (id: RsvpList) => (
    <div className="space-y-2">
      {searchBox("Search name, phone, Instagram, ref…")}
      {shownRsvps.length === 0 ? (
        empty(rsvpsOf(id).length === 0 ? "Nobody's RSVP'd yet." : "Nobody matches that search.")
      ) : (
        <ul className="-mx-4 sm:mx-0 border-y sm:border sm:rounded-md border-border divide-y divide-border">
          {shownRsvps.map((r) => {
            const inDoor = Boolean(r.checked_in_at);
            return (
              <li key={r.id} className="px-4 py-2.5 flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-body text-[13px] truncate">
                    {r.name}
                    {r.instagram && igLink(r.instagram)}
                  </p>
                  <p className="font-body text-[11px] text-muted-foreground truncate">
                    <span className="font-mono">{ticketRef(r.id)}</span> ·{" "}
                    <a href={`tel:${r.phone}`} className="underline underline-offset-2">
                      {localPhone(r.phone)}
                    </a>{" "}
                    · {inDoor ? `in ${sydney(r.checked_in_at)}` : sydney(r.created_at)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant={inDoor ? "default" : "outline"}
                  onClick={() => toggleIn(r)}
                  disabled={busy === r.id}
                  className="h-9 max-sm:h-10 flex-shrink-0"
                  aria-pressed={inDoor}
                >
                  {inDoor ? <Check className="w-4 h-4 mr-1" /> : null}
                  {inDoor ? "In" : "Check in"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => remove(r)}
                  disabled={busy === r.id}
                  className="h-9 w-9 max-sm:h-10 max-sm:w-10 p-0 flex-shrink-0 text-muted-foreground"
                  aria-label={`Take ${r.name} off the list`}
                >
                  <X className="w-4 h-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const appList = (
    <div className="space-y-2">
      {searchBox("Search name, phone, Instagram, topic…")}
      {shownApps.length === 0 ? (
        empty(apps.length === 0 ? "Nobody's applied yet." : "Nobody matches that search.")
      ) : (
        <ul className="-mx-4 sm:mx-0 border-y sm:border sm:rounded-md border-border divide-y divide-border">
          {shownApps.map((a) => (
            <li key={a.id} className="px-4 py-2.5">
              <p className="font-body text-[13px] truncate">
                {a.name}
                {a.instagram && igLink(a.instagram)}
              </p>
              <p className="font-body text-[12px] mt-0.5 whitespace-pre-wrap break-words">{a.topic}</p>
              <p className="font-body text-[11px] text-muted-foreground truncate mt-0.5">
                Slideshow: {a.slideshow ? "yes" : "no"} ·{" "}
                <a href={`tel:${a.phone}`} className="underline underline-offset-2">
                  {localPhone(a.phone)}
                </a>{" "}
                · {sydney(a.created_at)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  /** A free RSVP list's heading, numbers and people. */
  const rsvpSection = (id: RsvpList, title: string, when: string) => {
    const list = rsvpsOf(id);
    return (
      <>
        <div className="flex items-start justify-between gap-3 pt-2 border-t border-border">
          <div className="min-w-0">
            <p className="font-body text-[12px] font-medium flex items-center gap-1.5">
              <ListChecks className="w-3.5 h-3.5 flex-shrink-0" /> {title}
            </p>
            <p className="font-body text-[11px] text-muted-foreground mt-0.5">{when}</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => exportRsvps(id)} disabled={list.length === 0} className="h-9 max-sm:h-10 flex-shrink-0" aria-label={RSVP_LISTS[id].download}>
            <Download className="w-4 h-4 mr-1.5" />
            Download list
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {stat("RSVPs", list.length)}
          {stat("Checked in", list.filter((r) => r.checked_in_at).length)}
        </div>
        {listToggle(id, `Guest list (${list.length})`)}
        {open === id && guestList(id)}
      </>
    );
  };

  const stallList = (
    <div className="space-y-2">
      {searchBox(
        "Search brand, name, email, ref…",
        <Button
          size="sm"
          variant="outline"
          onClick={exportStalls}
          disabled={shownStalls.length === 0}
          className="h-9 max-sm:h-11 max-sm:w-11 max-sm:p-0"
          aria-label="Export stall bookings"
        >
          <Download className="w-4 h-4" />
        </Button>,
      )}
      {shownStalls.length === 0 ? (
        empty(stalls.length === 0 ? "No stalls booked yet." : "Nobody matches that search.")
      ) : (
        <ul className="-mx-4 sm:mx-0 border-y sm:border sm:rounded-md border-border divide-y divide-border">
          {shownStalls.map((o) => {
            const refunded = o.status === "refunded";
            const ig = instagramOf(o);
            return (
              <li key={o.id} className="px-4 py-2.5">
                <p className={`font-body text-[13px] truncate ${refunded ? "line-through text-muted-foreground" : ""}`}>
                  {brandOf(o) || "(no brand name)"}
                  {ig && igLink(ig)}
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
          Ticket sales, RSVPs and stall bookings aren't all switched on yet (the k3s-tickets function isn't up to date).
        </p>
      )}

      {ticketSection("art", "pt-1")}

      {rsvpSection("atlantis", "atlantisonajetski listening party · RSVPs", "Fri 18 Dec, 8pm–late · free with an RSVP")}

      <div className="flex items-start justify-between gap-3 pt-2 border-t border-border">
        <div className="min-w-0">
          <p className="font-body text-[12px] font-medium flex items-center gap-1.5">
            <ListChecks className="w-3.5 h-3.5 flex-shrink-0" /> BLEKO Takeover · RSVPs
          </p>
          <p className="font-body text-[11px] text-muted-foreground mt-0.5">Sat 19 Dec, 8pm–2am · free, RSVPs close at 4pm on the day</p>
          <button
            type="button"
            onClick={async () => {
              if (await copyText(BLEKO_LINK)) toast.success("RSVP link copied", { description: BLEKO_LINK });
              else toast(BLEKO_LINK);
            }}
            className="mt-1 inline-flex items-center gap-1 font-body text-[11px] text-muted-foreground underline underline-offset-2 max-sm:py-1.5"
            aria-label="Copy the BLEKO RSVP link"
          >
            <Copy className="w-3 h-3 flex-shrink-0" />
            knotsss.com/bleko
          </button>
        </div>
        <Button size="sm" variant="outline" onClick={() => exportRsvps("bleko")} disabled={rsvps.length === 0} className="h-9 max-sm:h-10 flex-shrink-0" aria-label="Download the BLEKO guest list">
          <Download className="w-4 h-4 mr-1.5" />
          Download list
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {stat("RSVPs", rsvps.length)}
        {stat("Checked in", inside)}
      </div>
      {listToggle("bleko", `Guest list (${rsvps.length})`)}
      {open === "bleko" && guestList("bleko")}

      {ticketSection("bleko-tickets", "pt-2 border-t border-border")}

      <p className="font-body text-[12px] font-medium flex items-center gap-1.5 pt-2 border-t border-border">
        <Store className="w-3.5 h-3.5" /> Local Brands Market stalls · Sun 20 Dec
      </p>
      <div className="grid grid-cols-2 gap-2">
        {stat("Booked", (
          <>
            {stallCount}
            <span className="text-muted-foreground text-[12px]"> / {STALLS}</span>
          </>
        ))}
        {stat("Taken", money(stallTaken))}
      </div>
      {bar(
        "Stalls",
        stallCount,
        STALLS,
        "fully booked",
        Boolean(switchedOff?.includes("stall")),
        heldStalls > 0 ? `${heldStalls} held by brands paying right now.` : undefined,
      )}
      {listToggle("stall", `Brands (${validStalls.length})`)}
      {open === "stall" && stallList}

      {ticketSection("opinions", "pt-2 border-t border-border")}

      <div className="flex items-start justify-between gap-3 pt-2 border-t border-border">
        <div className="min-w-0">
          <p className="font-body text-[12px] font-medium flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 flex-shrink-0" /> Unpopular Opinions Night · presenters
          </p>
          <p className="font-body text-[11px] text-muted-foreground mt-0.5">Applications from "Be a presenter" on the page</p>
        </div>
        <Button size="sm" variant="outline" onClick={exportApps} disabled={apps.length === 0} className="h-9 max-sm:h-10 flex-shrink-0" aria-label="Download the presenter applications">
          <Download className="w-4 h-4 mr-1.5" />
          Download list
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {stat("Applied", apps.length)}
        {stat("With a slideshow", apps.filter((a) => a.slideshow).length)}
      </div>
      {listToggle("presenters", `Applications (${apps.length})`)}
      {open === "presenters" && appList}

      {switchedOff && (
        <p className="font-body text-[11px] text-muted-foreground">
          {switchedOff.length
            ? `Switched off by you: ${switchedOff.map((p) => SWITCH_NAMES[p]).join(", ")}. `
            : ""}
          Ask Claude to stop ticket sales, RSVPs or stall bookings, or open them again.
        </p>
      )}
    </section>
  );
};

export default K3sPanel;
