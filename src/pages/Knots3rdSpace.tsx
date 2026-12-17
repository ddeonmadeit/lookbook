import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { supabase } from "@/integrations/supabase/client";
import KnotsMark from "@/components/KnotsMark";
import K3sLogo, { K3sWhereWhen } from "@/components/K3sLogo";
import { SiteMenu } from "@/components/SiteMenu";
import paperUrl from "@/assets/k3s/paper.webp";
import { paperGrainPixels } from "@/lib/paperGrain";
import { dollars } from "@/lib/nye";
import {
  DAYS,
  linkTarget,
  K3S,
  SLOTS,
  type K3sAvailability,
  type K3sBooking,
  type K3sDay,
  type K3sEvent,
  type K3sRsvp,
  type ProductId,
  type TicketId,
  type RsvpId,
  type K3sApplication,
  applyState,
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

/** The page's dark brown: the KNOTS icon's (cream on brown). */
const BROWN = "#271c15";

/**
 * The poster's paper, fixed behind the page: its soft lighting (an image) under fine grain, specks
 * and fibres that the browser draws at the screen's own resolution (in a worker, so nothing
 * stutters), fading in once ready.
 */
function Paper() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let stopped = false;
    let tile: HTMLCanvasElement | null = null;
    let worker: Worker | null = null;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const size = Math.round(512 * dpr) & ~1;
    const fill = () => {
      if (!tile || stopped) return;
      const { width, height } = el.getBoundingClientRect();
      const w = Math.round(width * dpr);
      const h = Math.round(height * dpr);
      if (!w || !h) return;
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      const ctx = el.getContext("2d");
      const pattern = ctx?.createPattern(tile, "repeat");
      if (!ctx || !pattern) return;
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
      el.classList.add("is-ready");
    };
    const paint = (px: Uint8ClampedArray) => {
      if (stopped) return;
      tile = document.createElement("canvas");
      tile.width = tile.height = size;
      tile.getContext("2d")?.putImageData(new ImageData(px, size, size), 0, 0);
      fill();
    };
    // Without workers: make it on the main thread when the page is idle.
    const onMainThread = () => {
      const go = () => !stopped && paint(paperGrainPixels(size, dpr));
      if ("requestIdleCallback" in window) window.requestIdleCallback(go, { timeout: 2000 });
      else setTimeout(go, 300);
    };
    try {
      worker = new Worker(new URL("../lib/paperGrain.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (e: MessageEvent<Uint8ClampedArray>) => {
        paint(e.data);
        worker?.terminate();
        worker = null;
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        onMainThread();
      };
      worker.postMessage({ size, dpr });
    } catch {
      onMainThread();
    }
    const resized = new ResizeObserver(fill);
    resized.observe(el);
    return () => {
      stopped = true;
      worker?.terminate();
      resized.disconnect();
    };
  }, []);
  return (
    <div className="k3s-paper" style={{ backgroundImage: `url(${paperUrl})` }} aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}

/** What the payment sheet says for each kind of ticket. */
const SHEETS: Record<TicketId, { title: string; when: string }> = {
  art: { title: "Art exhibition · Fri 18 Dec", when: "both sessions, 12pm–8pm" },
  "bleko-tickets": { title: "BLEKO Takeover · Sat 19 Dec", when: "8pm–2am" },
  opinions: { title: "Unpopular Opinions · Sun 20 Dec", when: "6pm–12am" },
};

/** The BLEKO night, as the RSVP sheet names it. */
const RSVP_NIGHTS: Record<RsvpId, { title: string; sub: string; label: string; button: string }> = {
  bleko: { title: "BLEKO Takeover · Sat 19 Dec", sub: "8pm–2am · free with an RSVP by 4pm on the day", label: "RSVP for the BLEKO Takeover", button: "RSVP" },
  atlantis: {
    title: "Listening party · Fri 18 Dec",
    sub: "atlantisonajetski · 8pm–late · free with an RSVP",
    label: "RSVP for the atlantisonajetski listening party",
    button: "RSVP to the listening party",
  },
};

/**
 * supabase.functions.invoke() reports any non-2xx as a generic error and
 * leaves `data` null; the reason worth showing is in the body.
 */
async function k3s<T>(body: Record<string, unknown>): Promise<{ data: (T & { error?: string }) | null; error: string | null }> {
  try {
    const { data, error } = await supabase.functions.invoke("k3s-tickets", { body });
    if (!error) return { data: data as T, error: null };
    const context = (error as { context?: Response }).context;
    if (context && typeof context.json === "function") {
      try {
        const parsed = await context.clone().json();
        return { data: parsed, error: parsed?.error ?? "Something went wrong — please try again." };
      } catch {
        /* not JSON */
      }
    }
    return { data: null, error: "Something went wrong — please try again." };
  } catch {
    return { data: null, error: "Connection problem — please try again." };
  }
}

const stripes = new Map<string, Promise<Stripe | null>>();
const stripeFor = (key: string) => {
  if (!stripes.has(key)) {
    // A failed load isn't cached, so trying again really tries again.
    const loading = loadStripe(key).catch(() => null);
    loading.then((s) => s || stripes.delete(key));
    stripes.set(key, loading);
  }
  return stripes.get(key)!;
};

interface Session {
  product: ProductId;
  clientSecret: string;
  publishableKey: string;
  sessionId: string;
  quantity: number;
  total: number;
}

/** What's said under the ticket, stall or RSVP button. */
type Messages = Partial<Record<ProductId | RsvpId, string | null>>;

/** The day's flyer, once it has one. Until then the card just shows what's on. */
function Flyer({ day }: { day: K3sDay }) {
  if (!day.flyer) return null;
  const { weekday, date } = dayLabel(day.date);
  return (
    <div className="k3s-flyer">
      <img src={day.flyer} alt={`Flyer for ${weekday} ${date}`} className="k3s-flyer-img" draggable={false} />
    </div>
  );
}

function StallStub({ booking, fresh }: { booking: K3sBooking; fresh: boolean }) {
  return (
    <div className={`k3s-stub${fresh ? " is-fresh" : ""}`}>
      <div className="k3s-stub-head">
        <span className="k3s-stub-label">Your stall</span>
        <span className="k3s-stub-in">Booked</span>
      </div>
      <dl className="k3s-stub-grid">
        <div>
          <dt>Brand</dt>
          <dd>{booking.brand || booking.name || "Your brand"}</dd>
        </div>
        <div>
          <dt>Stall</dt>
          <dd>{booking.quantity}</dd>
        </div>
        <div>
          <dt>Instagram</dt>
          <dd>{booking.instagram || "—"}</dd>
        </div>
        <div>
          <dt>Ref</dt>
          <dd className="k3s-mono">{booking.ref}</dd>
        </div>
      </dl>
      <p className="k3s-stub-note">We'll be in touch before the day about setting up.</p>
    </div>
  );
}

function TicketStub({ booking, fresh }: { booking: K3sBooking; fresh: boolean }) {
  return (
    <div className={`k3s-stub${fresh ? " is-fresh" : ""}`}>
      <div className="k3s-stub-head">
        <span className="k3s-stub-label">{booking.quantity === 1 ? "Your ticket" : "Your tickets"}</span>
        <span className="k3s-stub-in">You're in</span>
      </div>
      <dl className="k3s-stub-grid">
        <div>
          <dt>Name</dt>
          <dd>{booking.name || "Ticket holder"}</dd>
        </div>
        <div>
          <dt>Admits</dt>
          <dd>{booking.quantity}</dd>
        </div>
        <div>
          <dt>Paid</dt>
          <dd>{dollars(booking.total)}</dd>
        </div>
        <div>
          <dt>Ref</dt>
          <dd className="k3s-mono">{booking.ref}</dd>
        </div>
      </dl>
      <p className="k3s-stub-note">
        {booking.product === "art" ? "Good for both sessions, 12pm–8pm: the art exhibition and the paint & sip. " : ""}Show this screen or give your name at the door.
      </p>
    </div>
  );
}

function RsvpStub({ rsvp, fresh }: { rsvp: K3sRsvp; fresh: boolean }) {
  return (
    <div className={`k3s-stub${fresh ? " is-fresh" : ""}`}>
      <div className="k3s-stub-head">
        <span className="k3s-stub-label">Your RSVP</span>
        <span className="k3s-stub-in">On the list</span>
      </div>
      <dl className="k3s-stub-grid">
        <div>
          <dt>Name</dt>
          <dd>{rsvp.name}</dd>
        </div>
        <div>
          <dt>Ref</dt>
          <dd className="k3s-mono">{rsvp.ref}</dd>
        </div>
      </dl>
      <p className="k3s-stub-note">Free entry. Show this screen or give your name at the door.</p>
    </div>
  );
}

/** Name, phone number and (if they like) Instagram: all an RSVP needs. */
function RsvpForm({ event, onDone }: { event: RsvpId; onDone: (rsvp: K3sRsvp, already: boolean) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [instagram, setInstagram] = useState("");
  const [extra, setExtra] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    if (!name.trim()) return setError("Add your name.");
    // The server tidies and checks it properly; this just catches a number that's clearly short.
    if (phone.replace(/\D/g, "").length < 8) return setError("Enter a valid phone number.");
    setSending(true);
    setError(null);
    const { data, error: failed } = await k3s<{ status: "confirmed" | "already"; rsvp: K3sRsvp }>({
      action: "rsvp",
      event,
      name,
      phone,
      instagram,
      extra,
    });
    setSending(false);
    if (failed || !data?.rsvp) return setError(failed ?? "Something went wrong — please try again.");
    onDone(data.rsvp, data.status === "already");
  };

  return (
    <form className="k3s-form" onSubmit={submit} noValidate>
      <label className="k3s-field">
        <span>Name</span>
        <input
          ref={first}
          className="k3s-input"
          type="text"
          name="name"
          autoComplete="name"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name"
          required
        />
      </label>
      <label className="k3s-field">
        <span>Phone</span>
        <input
          className="k3s-input"
          type="tel"
          name="phone"
          inputMode="tel"
          autoComplete="tel"
          maxLength={24}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="0412 345 678"
          required
        />
      </label>
      <label className="k3s-field">
        <span>
          Instagram <em>optional</em>
        </span>
        <input
          className="k3s-input"
          type="text"
          name="instagram"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={60}
          value={instagram}
          onChange={(e) => setInstagram(e.target.value)}
          placeholder="@yourhandle"
        />
      </label>
      {/* People never see this; bots fill in every field. */}
      <label className="k3s-hp" aria-hidden="true">
        Leave this empty
        <input type="text" name="extra" tabIndex={-1} autoComplete="off" value={extra} onChange={(e) => setExtra(e.target.value)} />
      </label>
      {error && (
        <p className="k3s-form-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="k3s-btn is-primary is-wide" disabled={sending}>
        {sending ? "Sending…" : RSVP_NIGHTS[event].button}
      </button>
      <p className="k3s-form-note">Free entry. Your name goes on the list for the door; we'll only use your number about this night.</p>
    </form>
  );
}

/** "Be a presenter" at Unpopular Opinions Night: name, number, Instagram, topic, and whether they'll have a slideshow. */
function PresenterForm({ onDone }: { onDone: (application: K3sApplication, updated: boolean) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [instagram, setInstagram] = useState("");
  const [topic, setTopic] = useState("");
  const [slideshow, setSlideshow] = useState<boolean | null>(null);
  const [extra, setExtra] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    if (!name.trim()) return setError("Add your name.");
    if (phone.replace(/\D/g, "").length < 8) return setError("Enter a valid phone number.");
    if (!topic.trim()) return setError("Tell us your topic.");
    if (slideshow === null) return setError("Say whether you'll have a slideshow.");
    setSending(true);
    setError(null);
    const { data, error: failed } = await k3s<{ status: "received" | "updated"; application: K3sApplication }>({
      action: "apply",
      event: "opinions",
      name,
      phone,
      instagram,
      topic,
      slideshow,
      extra,
    });
    setSending(false);
    if (failed || !data?.application) return setError(failed ?? "Something went wrong — please try again.");
    onDone(data.application, data.status === "updated");
  };

  return (
    <form className="k3s-form" onSubmit={submit} noValidate>
      <label className="k3s-field">
        <span>Name</span>
        <input ref={first} className="k3s-input" type="text" name="name" autoComplete="name" maxLength={80} value={name}
          onChange={(e) => setName(e.target.value)} placeholder="Your name" required />
      </label>
      <label className="k3s-field">
        <span>Phone</span>
        <input className="k3s-input" type="tel" name="phone" inputMode="tel" autoComplete="tel" maxLength={24} value={phone}
          onChange={(e) => setPhone(e.target.value)} placeholder="0412 345 678" required />
      </label>
      <label className="k3s-field">
        <span>Instagram</span>
        <input className="k3s-input" type="text" name="instagram" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          maxLength={60} value={instagram} onChange={(e) => setInstagram(e.target.value)} placeholder="@yourhandle" />
      </label>
      <label className="k3s-field">
        <span>Your topic</span>
        <textarea className="k3s-input k3s-textarea" name="topic" maxLength={500} rows={3} value={topic}
          onChange={(e) => setTopic(e.target.value)} placeholder="Your unpopular opinion" required />
      </label>
      <fieldset className="k3s-field k3s-choice">
        <legend>We'll have a projector. Will you plan to have a slideshow?</legend>
        <div className="k3s-choice-row">
          {([true, false] as const).map((yes) => (
            <label key={String(yes)} className={`k3s-tick${slideshow === yes ? " is-on" : ""}`}>
              <input type="checkbox" name={yes ? "slideshow-yes" : "slideshow-no"} checked={slideshow === yes}
                onChange={(e) => setSlideshow(e.target.checked ? yes : null)} />
              <span>{yes ? "Yes" : "No"}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {/* People never see this; bots fill in every field. */}
      <label className="k3s-hp" aria-hidden="true">
        Leave this empty
        <input type="text" name="extra" tabIndex={-1} autoComplete="off" value={extra} onChange={(e) => setExtra(e.target.value)} />
      </label>
      {error && (
        <p className="k3s-form-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="k3s-btn is-primary is-wide" disabled={sending}>
        {sending ? "Sending…" : "Send application"}
      </button>
      <p className="k3s-form-note">We'll only use your details about this night, and get in touch if you're on.</p>
    </form>
  );
}

/**
 * Knots 3rd Space: a week at 83 Oxford St. One card per day: what's on, from
 * the schedule, under the day's flyer once it has one. Tickets for the art
 * exhibition (one covers the day and the night) and brand stalls at the market
 * are paid for right here, in Stripe's form; the BLEKO night is free with an
 * RSVP; everything else is free and open.
 *
 * `focus` (knotsss.com/bleko, knotsss.com/opinions), or #bleko / #opinions in the address, opens it on
 * that day's card or that session.
 */
const Knots3rdSpace = ({ focus }: { focus?: string }) => {
  const [availability, setAvailability] = useState<K3sAvailability | null>(null);
  const [failed, setFailed] = useState(false);
  const [starting, setStarting] = useState<ProductId | null>(null);
  const [confirming, setConfirming] = useState<ProductId | null>(null);
  const [messages, setMessages] = useState<Messages>({});
  const [session, setSession] = useState<Session | null>(null);
  const [rsvpOpen, setRsvpOpen] = useState<RsvpId | null>(null);
  const [presenterOpen, setPresenterOpen] = useState(false);
  const [applied, setApplied] = useState<{ application: K3sApplication; updated: boolean } | null>(null);
  // How many tickets of each kind; and what's typed in a quantity box while it's being edited (it may be empty mid-edit).
  const [quantities, setQuantities] = useState<Record<TicketId, number>>({ art: 1, "bleko-tickets": 1, opinions: 1 });
  const [qtyText, setQtyText] = useState<Partial<Record<TicketId, string | null>>>({});
  const setQuantity = (id: TicketId, n: number) => setQuantities((q) => ({ ...q, [id]: n }));
  const [bookings, setBookings] = useState<K3sBooking[]>(() => savedBookings());
  const [rsvps, setRsvps] = useState<K3sRsvp[]>(() => savedRsvps());
  const [freshRef, setFreshRef] = useState<string | null>(null);
  // The day a link pointed at, lit up for a moment once it's in view.
  const [lit, setLit] = useState<string | null>(null);
  const stubRefs = useRef<Partial<Record<keyof Messages, HTMLDivElement | null>>>({});

  const say = (key: keyof Messages, message: string | null) => setMessages((m) => ({ ...m, [key]: message }));
  const showStubs = (key: keyof Messages) =>
    setTimeout(() => stubRefs.current[key]?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);

  // Page identity: its own title, brown browser chrome, and the page scrolls as the document
  // itself, which is smoother on phones (the rest of the site scrolls inside a fixed box).
  useEffect(() => {
    const prevTitle = document.title;
    const target = focus ? linkTarget(focus) : null;
    document.title = target?.event
      ? `${target.event.title} — ${K3S.name}`
      : target
        ? `${target.day.title}${target.day.events.some((e) => e.entry === "rsvp") ? " · RSVP" : ""} — ${K3S.name}`
        : `${K3S.name} — ${K3S.venue} · ${K3S.datesShort}`;
    const theme = document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const prevTheme = theme?.content;
    if (theme) theme.content = BROWN;
    document.documentElement.classList.add("k3s-doc");
    return () => {
      document.title = prevTitle;
      // Opened straight onto this page, its own HTML already said brown: hand back
      // the site's colour (index.html's) instead.
      if (theme) theme.content = prevTheme && prevTheme !== BROWN ? prevTheme : "#0f0e0d";
      document.documentElement.classList.remove("k3s-doc", "k3s-locked");
    };
  }, [focus]);

  // A link straight to a day (knotsss.com/bleko, or #bleko) or a session (knotsss.com/opinions, or
  // #opinions): bring it into view and light it up. Once the page knows what's on (what's on sale
  // changes the size of the cards above it, e.g. BLEKO's tickets once its RSVPs close) and the
  // fonts are in, so the spot it lands on stays put; or after 3s if the answer's slow.
  // If it had to go before the answer came, it lines up again once it's in (unless they've moved on).
  const known = availability !== null || failed;
  const jumped = useRef<"no" | "early" | "done">("no");
  const moved = useRef(false);
  useEffect(() => {
    const anchor = focus ?? decodeURIComponent(window.location.hash.slice(1));
    if (jumped.current === "done" || (jumped.current === "early" && !known) || !anchor || !linkTarget(anchor)) return;
    let stopped = false;
    const timers: number[] = [];
    const go = () => {
      const target = document.getElementById(anchor);
      if (stopped || !target) return;
      if (jumped.current === "early" && moved.current) {
        jumped.current = "done";
        return;
      }
      jumped.current = known ? "done" : "early";
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
      setLit(anchor);
    };
    const start = () => timers.push(window.setTimeout(() => (document.fonts?.ready ?? Promise.resolve()).then(go), 50));
    if (known) start();
    else timers.push(window.setTimeout(start, 3000));
    return () => {
      stopped = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [focus, known]);
  // Scrolling, tapping or a key from the visitor: they've moved on, so a late answer won't pull the page back.
  useEffect(() => {
    const mark = () => {
      moved.current = true;
    };
    const events = ["wheel", "touchstart", "keydown", "mousedown"] as const;
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, mark));
  }, []);
  // …and the glow settles after a moment.
  useEffect(() => {
    if (!lit) return;
    const t = window.setTimeout(() => setLit(null), 2400);
    return () => window.clearTimeout(t);
  }, [lit]);

  const refresh = useCallback(async () => {
    const { data, error } = await k3s<K3sAvailability>({ action: "availability" });
    if (error || !data?.products) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setAvailability(data);
  }, []);

  // What's open, kept fresh while the page is open and on screen.
  useEffect(() => {
    refresh();
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), 30_000);
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const artLimit = maxPerOrder(availability, "art");
  const blekoLimit = maxPerOrder(availability, "bleko-tickets");
  const opinionsLimit = maxPerOrder(availability, "opinions");
  const limitOf = (id: TicketId) => (id === "art" ? artLimit : id === "bleko-tickets" ? blekoLimit : opinionsLimit);
  useEffect(() => {
    setQuantities((q) =>
      q.art > artLimit || q["bleko-tickets"] > blekoLimit || q.opinions > opinionsLimit
        ? { art: Math.min(q.art, artLimit), "bleko-tickets": Math.min(q["bleko-tickets"], blekoLimit), opinions: Math.min(q.opinions, opinionsLimit) }
        : q,
    );
  }, [artLimit, blekoLimit, opinionsLimit]);

  const confirm = useCallback(
    async (sessionId: string, product: ProductId | null) => {
      if (product) setConfirming(product);
      try {
        // The payment can land a moment after Stripe hands back, so ask a few times.
        for (let attempt = 0; attempt < 6; attempt++) {
          const { data } = await k3s<{ status: string; booking: K3sBooking | null }>({ action: "confirm", session_id: sessionId });
          if (data?.status === "paid" && data.booking) {
            const booking = data.booking;
            setBookings(saveBooking(booking));
            setFreshRef(booking.ref);
            // Ready for someone else's: back to one ticket.
            if (booking.product !== "stall") setQuantities((q) => ({ ...q, [booking.product]: 1 }));
            say(booking.product, null);
            showStubs(booking.product);
            refresh();
            return;
          }
          if (data?.status === "expired") break;
          await new Promise((r) => setTimeout(r, 1500));
        }
        say(product ?? "art", "We couldn't confirm that payment yet. If you were charged, you're booked — reload this page in a minute.");
      } finally {
        setConfirming(null);
      }
    },
    [refresh],
  );

  // Back from a payment that needed a redirect (some banks do).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id");
    if (!sessionId) return;
    window.history.replaceState(null, "", window.location.pathname);
    confirm(sessionId, null);
  }, [confirm]);

  const start = async (product: ProductId) => {
    if (saleState(availability, failed, product) !== "on-sale" || starting || confirming) return;
    const qty = product === "stall" ? 1 : quantities[product];
    setStarting(product);
    say(product, null);
    const { data, error } = await k3s<{ client_secret: string; publishable_key: string; session_id: string; quantity: number; total: number }>({
      action: "checkout",
      product,
      quantity: qty,
      return_url: `${window.location.origin}/knots-3rd-space/`,
    });
    setStarting(null);
    if (error || !data?.client_secret) {
      say(product, error ?? "Something went wrong — please try again.");
      refresh();
      return;
    }
    setSession({
      product,
      clientSecret: data.client_secret,
      publishableKey: data.publishable_key,
      sessionId: data.session_id,
      quantity: data.quantity ?? qty,
      total: data.total ?? priceOf(availability, product) * qty,
    });
  };

  const closeSheet = useCallback(() => {
    setRsvpOpen(null);
    setPresenterOpen(false);
    setSession((s) => {
      // Give the places back now rather than when the payment form times out.
      if (s) k3s({ action: "release", session_id: s.sessionId }).then(() => refresh());
      return null;
    });
  }, [refresh]);

  const sheetOpen = Boolean(session) || Boolean(rsvpOpen) || presenterOpen;

  // The page behind a sheet stays put.
  useEffect(() => {
    document.documentElement.classList.toggle("k3s-locked", sheetOpen);
  }, [sheetOpen]);

  // If the payment form can't load (a dropped connection, a blocker), say so rather than leave
  // an empty sheet, and give the places back.
  useEffect(() => {
    if (!session) return;
    let current = true;
    stripeFor(session.publishableKey).then((stripe) => {
      if (stripe || !current) return;
      const product = session.product;
      closeSheet();
      say(product, "The payment form couldn't load — check your connection and try again.");
    });
    return () => {
      current = false;
    };
  }, [session, closeSheet]);

  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeSheet();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheetOpen, closeSheet]);

  const onComplete = useCallback(() => {
    setSession((s) => {
      if (s) confirm(s.sessionId, s.product);
      return null;
    });
  }, [confirm]);

  const checkoutOptions = useMemo(
    () => (session ? { clientSecret: session.clientSecret, onComplete } : null),
    [session, onComplete],
  );

  const onRsvp = (rsvp: K3sRsvp, already: boolean) => {
    setRsvps(saveRsvp(rsvp));
    setFreshRef(rsvp.ref);
    setRsvpOpen(null);
    say(rsvp.event, already ? "You were already on the list — we've updated your details." : null);
    showStubs(rsvp.event);
    refresh();
  };

  const stallState = saleState(availability, failed, "stall");
  const stallPrice = priceOf(availability, "stall");
  const listState = rsvpState(availability, failed, "bleko");
  const atlantisState = rsvpState(availability, failed, "atlantis");
  const stallBookings = bookings.filter((b) => b.product === "stall");
  const ticketsFor = (id: TicketId) => bookings.filter((b) => b.product === id);

  const ticketLabel = (id: TicketId) => {
    const state = saleState(availability, failed, id);
    return state === "sold-out"
      ? "Sold out"
      : state === "closed"
        ? "Sales closed"
        : state === "unavailable"
          ? "On sale soon"
          : confirming === id
            ? "Confirming…"
            : starting === id
              ? "Opening…"
              : `${ticketsFor(id).length ? "Buy more" : "Get tickets"} · ${dollars(priceOf(availability, id) * quantities[id])}`;
  };

  // The BLEKO night: free with an RSVP until the guest list closes (4pm on the day), then $15 tickets.
  const listShut = listState === "full" || listState === "closed";
  const blekoTixState = saleState(availability, failed, "bleko-tickets");
  const blekoTicketsOut = blekoTixState === "on-sale" || blekoTixState === "sold-out" || blekoTixState === "closed";
  // Tickets bought on this phone always show (at the door, even with no reception to ask the server).
  const showBlekoTickets = blekoTicketsOut || ticketsFor("bleko-tickets").length > 0;

  const stallLabel =
    stallState === "sold-out"
      ? "Stalls fully booked"
      : stallState === "closed"
        ? "Bookings closed"
        : stallState === "unavailable"
          ? "Bookings open soon"
          : confirming === "stall"
            ? "Confirming…"
            : starting === "stall"
              ? "Opening…"
              : `Book a stall · ${dollars(stallPrice)}`;

  /** A night's free RSVP: the BLEKO night (the guest list, then tickets) or the listening party. */
  const rsvpBlock = (id: RsvpId) => {
    const state = id === "bleko" ? listState : atlantisState;
    const shut = state === "full" || state === "closed";
    const mine = rsvps.filter((r) => r.event === id);
    const label =
      id === "bleko" && shut
        ? "Guest list full"
        : state === "full"
          ? "Guest list full"
          : state === "closed"
            ? "RSVPs closed"
            : state === "unavailable"
              ? "RSVPs open soon"
              : mine.length
                ? "RSVP someone else"
                : RSVP_NIGHTS[id].button;
    return (
      <div className="k3s-rsvp" data-rsvp={id}>
        <p className="k3s-tag is-paid">
          {id === "bleko" && listShut && blekoTicketsOut ? `${dollars(priceOf(availability, "bleko-tickets"))} entry` : "Free with RSVP"}
        </p>
        {mine.length > 0 && (
          <div
            className="k3s-stubs"
            ref={(el) => {
              stubRefs.current[id] = el;
            }}
          >
            {mine.map((r) => (
              <RsvpStub key={r.ref} rsvp={r} fresh={r.ref === freshRef} />
            ))}
          </div>
        )}
        <button
          type="button"
          className={`k3s-btn is-wide ${mine.length ? "is-outline" : "is-primary"}`}
          onClick={() => {
            say(id, null);
            setRsvpOpen(id);
          }}
          disabled={state !== "open"}
        >
          {label}
        </button>
        {/* Shown while the page asks, too, so nothing below moves once it knows (the #bleko link scrolls to a card further down). */}
        {(state === "open" || (state === "loading" && id !== "bleko")) && (
          <p className="k3s-rsvp-note">
            {id === "bleko" ? `RSVP by ${K3S.blekoRsvpBy} to get in free.` : "Free with an RSVP: you're on the list at the door."}
          </p>
        )}
        {messages[id] && (
          <p className="k3s-message" role="status">
            {messages[id]}
          </p>
        )}
      </div>
    );
  };

  /** Tickets of one kind: what's been bought on this phone, how many, and the button. */
  const ticketsBlock = (id: TicketId, intro?: ReactNode) => {
    const state = saleState(availability, failed, id);
    const mine = ticketsFor(id);
    const quantity = quantities[id];
    const limit = limitOf(id);
    const typed = qtyText[id];
    return (
      <div className="k3s-sale" data-product={id}>
        {intro}
        {mine.length > 0 && (
          <div
            className="k3s-stubs"
            ref={(el) => {
              stubRefs.current[id] = el;
            }}
          >
            {mine.map((b) => (
              <TicketStub key={b.ref} booking={b} fresh={b.ref === freshRef} />
            ))}
          </div>
        )}
        <div className="k3s-buy">
          {/* Shown while the page asks what's on sale too (just not usable yet), so nothing jumps once it knows. */}
          {(state === "on-sale" || state === "loading") && (
            <div className="k3s-stepper" role="group" aria-label="Number of tickets">
              <button
                type="button"
                onClick={() => setQuantity(id, Math.max(1, quantity - 1))}
                disabled={state !== "on-sale" || quantity <= 1}
                aria-label="One fewer ticket"
              >
                −
              </button>
              <input
                className="k3s-qty"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label="Number of tickets"
                disabled={state !== "on-sale"}
                value={typed ?? String(quantity)}
                onFocus={(e) => {
                  setQtyText((t) => ({ ...t, [id]: String(quantity) }));
                  e.currentTarget.select();
                }}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "").slice(0, 3);
                  setQtyText((t) => ({ ...t, [id]: digits }));
                  const n = Number(digits);
                  if (n >= 1) setQuantity(id, Math.min(limit, n));
                }}
                onBlur={() => setQtyText((t) => ({ ...t, [id]: null }))}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <button
                type="button"
                onClick={() => setQuantity(id, Math.min(limit, quantity + 1))}
                disabled={state !== "on-sale" || quantity >= limit}
                aria-label="One more ticket"
              >
                +
              </button>
            </div>
          )}
          <button
            type="button"
            className="k3s-btn is-primary"
            onClick={() => start(id)}
            disabled={state !== "on-sale" || Boolean(starting || confirming)}
          >
            {ticketLabel(id)}
          </button>
        </div>
        {messages[id] && (
          <p className="k3s-message" role="alert">
            {messages[id]}
          </p>
        )}
      </div>
    );
  };

  const stallsBlock = (
    <div className="k3s-sellers" data-product="stall">
      <p className="k3s-sellers-label">For brands</p>
      <p className="k3s-sellers-text">
        Got a vintage or local clothing brand? Book a stall for the day: {dollars(stallPrice)}, one stall per booking.
      </p>
      {stallBookings.length > 0 && (
        <div
          className="k3s-stubs"
          ref={(el) => {
            stubRefs.current.stall = el;
          }}
        >
          {stallBookings.map((b) => (
            <StallStub key={b.ref} booking={b} fresh={b.ref === freshRef} />
          ))}
        </div>
      )}
      <button
        type="button"
        className="k3s-btn is-outline is-wide"
        onClick={() => start("stall")}
        disabled={stallState !== "on-sale" || Boolean(starting || confirming)}
      >
        {stallLabel}
      </button>
      {messages.stall && (
        <p className="k3s-message" role="alert">
          {messages.stall}
        </p>
      )}
    </div>
  );

  const onApplied = (application: K3sApplication, updated: boolean) => {
    setApplied({ application, updated });
    setPresenterOpen(false);
  };

  // Unpopular Opinions Night: $10 online until it starts, $15 at the door; and the call for presenters.
  const opinionsState = saleState(availability, failed, "opinions");
  const callState = applyState(availability, failed, "opinions");
  const opinionsBlock = (
    <>
      <p className="k3s-tag is-paid">
        {opinionsState === "closed" ? `${dollars(K3S.opinionsDoorPrice)} at the door` : `${dollars(priceOf(availability, "opinions"))} entry`}
      </p>
      {ticketsBlock(
        "opinions",
        <p className="k3s-sale-text">
          {opinionsState === "closed"
            ? `Online tickets have closed: it's ${dollars(K3S.opinionsDoorPrice)} at the door.`
            : `${dollars(priceOf(availability, "opinions"))} tickets online until ${K3S.opinionsOnlineUntil}, or ${dollars(K3S.opinionsDoorPrice)} at the door.`}
        </p>,
      )}
      <div className="k3s-sellers" data-call="opinions">
        <p className="k3s-sellers-label">Be a presenter</p>
        <p className="k3s-sellers-text">Got an unpopular opinion? Apply to present it on the night.</p>
        {applied ? (
          <p className="k3s-message" role="status">
            {applied.updated ? "We've updated your application" : "Application sent"}, {applied.application.name}. We'll be in touch.
          </p>
        ) : (
          <button
            type="button"
            className="k3s-btn is-outline is-wide"
            onClick={() => setPresenterOpen(true)}
            disabled={callState !== "open"}
          >
            {callState === "closed" ? "Applications closed" : callState === "unavailable" ? "Applications open soon" : "Be a presenter"}
          </button>
        )}
      </div>
    </>
  );

  const eventRow = (e: K3sEvent, day: K3sDay) => (
    <section key={`${e.slot}-${e.title}`} id={e.anchor} className={`k3s-event is-${e.slot}${e.anchor && lit === e.anchor ? " is-lit" : ""}`}>
      <p className="k3s-slot">
        <span className="k3s-slot-dot" aria-hidden />
        {SLOTS[e.slot]}
        {e.time ? ` · ${e.time}` : ""}
      </p>
      <h4 className="k3s-event-title">{e.title}</h4>
      {e.blurb && <p className="k3s-event-blurb">{e.blurb}</p>}
      {e.entry === "rsvp" ? (
        <>
          {rsvpBlock(e.rsvp ?? "bleko")}
          {/* Once the guest list closes, the night's tickets. */}
          {e.tickets && showBlekoTickets && ticketsBlock(e.tickets)}
        </>
      ) : e.entry === "ticket" && e.tickets === "opinions" ? (
        opinionsBlock
      ) : e.entry === "ticket" ? (
        <p className="k3s-tag is-paid">
          {(e.tag ?? "{price} entry").replace("{price}", dollars(priceOf(availability, day.tickets ?? "art")))}
        </p>
      ) : (
        <p className="k3s-tag">Free entry</p>
      )}
      {e.stalls && stallsBlock}
    </section>
  );

  return (
    <div className="k3s">
      <style>{STYLE}</style>
      <Paper />

      <header className="k3s-header">
        <div className="k3s-header-start">
          {/* The site's menu, as on every page (the way to the store), in this page's dark brown. */}
          <SiteMenu className="k3s-menu-btn" tone="brown" />
          <Link to="/" className="k3s-home" aria-label="KNOTS — home">
            <KnotsMark className="k3s-home-mark" />
          </Link>
        </div>
        <span className="k3s-header-meta">{K3S.datesShort}</span>
      </header>

      <main className="k3s-main">
        <section className="k3s-hero">
          {/* The poster's lockup: the logo, then its address-and-dates line (the address opens Maps). */}
          <div className="k3s-lockup k3s-rise" style={{ "--i": 0 } as CSSProperties}>
            <h1 className="k3s-title">
              <K3sLogo className="k3s-logo" />
              <span className="k3s-sr">Knots 3rd Space</span>
            </h1>
            <p className="k3s-where">
              <K3sWhereWhen className="k3s-where-art" mapsUrl={K3S.mapsUrl} label={`${K3S.venue} (opens Maps)`} />
              <span className="k3s-sr">{K3S.dates}</span>
            </p>
          </div>
          <p className="k3s-sub k3s-rise" style={{ "--i": 1 } as CSSProperties}>
            <span className="k3s-tagline">For the community</span>
          </p>
        </section>

        <div className="k3s-days">
          {DAYS.map((day, i) => {
            const { weekday, date } = dayLabel(day.date);
            return (
              <article
                key={day.date}
                id={day.anchor}
                className={`k3s-day k3s-rise${day.anchor && lit === day.anchor ? " is-lit" : ""}`}
                style={{ "--i": i + 2 } as CSSProperties}
                aria-label={`${weekday} ${date}: ${day.title}`}
              >
                <Flyer day={day} />
                <div className="k3s-day-body">
                  <h2 className="k3s-date">
                    <span className="k3s-date-wd">{weekday}</span>{" "}
                    <span className="k3s-date-dm">{date}</span>
                  </h2>
                  <h3 className="k3s-day-title">{day.title}</h3>
                  {day.tickets &&
                    ticketsBlock(
                      day.tickets,
                      <p className="k3s-sale-text">
                        {(day.ticketNote ?? "One {price} ticket covers the day and the night, whichever you buy it for.").replace(
                          "{price}",
                          dollars(priceOf(availability, day.tickets)),
                        )}
                      </p>,
                    )}
                  {day.events.map((e) => eventRow(e, day))}
                </div>
              </article>
            );
          })}
        </div>

        <section className="k3s-more k3s-rise" style={{ "--i": DAYS.length + 2 } as CSSProperties} aria-label={`${K3S.more}: to be announced`}>
          <p className="k3s-more-head">
            <span>{K3S.more}</span> To be announced
          </p>
          <p className="k3s-more-text">This could be yours: your ideas, your event, free to book.</p>
          <a className="k3s-more-link" href={`https://instagram.com/${K3S.instagram}`} target="_blank" rel="noopener noreferrer">
            Reach out: @{K3S.instagram}
          </a>
        </section>
      </main>

      <footer className="k3s-footer">
        <a href={K3S.mapsUrl} target="_blank" rel="noopener noreferrer">
          {K3S.venue} · Directions
        </a>
      </footer>

      {sheetOpen && (
        <div
          className="k3s-sheet-wrap"
          role="dialog"
          aria-modal="true"
          aria-label={session ? (session.product === "stall" ? "Book your stall" : "Buy tickets") : presenterOpen ? "Be a presenter" : RSVP_NIGHTS[rsvpOpen ?? "bleko"].label}
        >
          <button type="button" className="k3s-sheet-backdrop" aria-label="Close" onClick={closeSheet} />
          <div className="k3s-sheet">
            <div className="k3s-sheet-head">
              <div>
                <p className="k3s-sheet-title">
                  {session ? (session.product === "stall" ? "Market stall · Sun 20 Dec" : SHEETS[session.product].title) : presenterOpen ? "Be a presenter" : RSVP_NIGHTS[rsvpOpen ?? "bleko"].title}
                </p>
                <p className="k3s-sheet-sub">
                  {session
                    ? session.product === "stall"
                      ? `${dollars(session.total)} AUD · add your brand below`
                      : `${session.quantity} ${session.quantity === 1 ? "ticket" : "tickets"} · ${dollars(session.total)} AUD · ${SHEETS[session.product].when}`
                    : presenterOpen
                      ? "Unpopular Opinions Night · Sun 20 Dec, 6pm–12am"
                      : RSVP_NIGHTS[rsvpOpen ?? "bleko"].sub}
                </p>
              </div>
              <button type="button" className="k3s-sheet-close" onClick={closeSheet} aria-label="Close">
                ×
              </button>
            </div>
            <div className={`k3s-sheet-body${session ? "" : " is-form"}`}>
              {session && checkoutOptions ? (
                <EmbeddedCheckoutProvider stripe={stripeFor(session.publishableKey)} options={checkoutOptions}>
                  <EmbeddedCheckout />
                </EmbeddedCheckoutProvider>
              ) : presenterOpen ? (
                <PresenterForm onDone={onApplied} />
              ) : (
                <RsvpForm event={rsvpOpen ?? "bleko"} onDone={onRsvp} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const STYLE = `
  /* The page scrolls as the document: smoother on phones than a scrolling box. */
  html.k3s-doc {
    height: auto; overflow-x: hidden; overflow-y: auto; overscroll-behavior-y: auto;
    padding: 0; background: ${BROWN};
  }
  html.k3s-doc body { height: auto; min-height: 100%; overflow: visible; background: ${BROWN}; }
  html.k3s-doc #root { height: auto; }
  html.k3s-doc.k3s-locked, html.k3s-doc.k3s-locked body { overflow: hidden; }

  .k3s, .k3s *, .k3s *::before, .k3s *::after { box-sizing: border-box; }
  .k3s {
    /* Bone and light taupe on the KNOTS brown; cards and tickets a shade lighter. */
    --bone: #efe8dc;
    --taupe: #d6caba;
    --line: rgba(239, 232, 220, 0.14);
    --card: #2d2018;
    position: relative; min-height: 100vh; min-height: 100dvh;
    background: transparent; color: var(--bone);
    font-family: var(--font-body);
    padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
    -webkit-font-smoothing: antialiased;
  }
  .k3s h1, .k3s h2, .k3s h3 { font-family: var(--font-display); }
  .k3s-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }

  /* The poster's paper, fixed behind everything (a layer of its own, so it works on iPhones too). */
  .k3s-paper {
    position: fixed; top: 0; left: 0; width: 100%; height: 100vh; height: 100lvh; z-index: 0; pointer-events: none;
    background-color: ${BROWN}; background-position: center; background-size: cover; background-repeat: no-repeat;
  }
  .k3s-paper canvas { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; transition: opacity .9s ease; }
  .k3s-paper canvas.is-ready { opacity: 1; }
  .k3s-header, .k3s-main, .k3s-footer { position: relative; z-index: 1; }

  .k3s-header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 18px 20px 6px; max-width: 1180px; margin: 0 auto;
  }
  .k3s-header-start { display: flex; align-items: center; gap: 12px; }
  /* The site's menu button: the "+" as in the store, cream here, with a full-size tap area. */
  .k3s-menu-btn {
    display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; margin: -12px -4px -12px -14px;
    padding: 0; border: 0; border-radius: 8px; background: none; color: var(--bone); cursor: pointer; transition: opacity .2s;
  }
  .k3s-menu-btn:hover { opacity: 0.75; }
  .k3s-menu-btn:focus-visible { outline: 1px solid var(--bone); outline-offset: -6px; }
  .k3s-home { color: var(--bone); display: inline-flex; padding: 6px; margin: -6px; border-radius: 8px; transition: opacity .2s; }
  .k3s-home:hover { opacity: 0.75; }
  .k3s-home:focus-visible { outline: 1px solid var(--bone); outline-offset: 2px; }
  .k3s-home-mark { width: 34px; height: auto; }
  .k3s-header-meta { font-size: 11px; font-weight: 500; letter-spacing: 0.2em; text-transform: uppercase; color: var(--taupe); }

  .k3s-main { max-width: 1180px; margin: 0 auto; padding: 18px 20px 28px; }

  .k3s-rise { opacity: 0; transform: translateY(14px); animation: k3sRise .8s cubic-bezier(.2,.7,.2,1) forwards; animation-delay: calc(var(--i, 0) * 80ms + 60ms); }
  @keyframes k3sRise { to { opacity: 1; transform: none; } }

  /* Hero */
  .k3s-hero { margin-bottom: 26px; }
  /* On bigger screens the logo, its line and "For the community" sit centred. */
  @media (min-width: 720px) {
    .k3s-hero { display: flex; flex-direction: column; align-items: center; text-align: center; }
  }
  /* The poster's lockup: full width on a phone, up to 720px wide on bigger screens. The logo and its
     address line share a width, so they keep the poster's proportions and spacing. */
  .k3s-lockup { width: 100%; max-width: 720px; }
  .k3s-title { position: relative; margin: 0; line-height: 0; }
  .k3s-logo { display: block; width: 100%; height: auto; }
  .k3s-where { position: relative; margin: 0; line-height: 0; }
  .k3s-where-art { display: block; width: 100%; height: auto; }
  .k3s-where-place { cursor: pointer; outline: none; }
  .k3s-where-place path { transition: opacity .2s; }
  @media (hover: hover) { .k3s-where-place:hover path { opacity: .75; } }
  .k3s-where-place:focus-visible { outline: 2px solid var(--bone); outline-offset: 3px; }
  .k3s-sub { margin: 16px 0 0; display: grid; gap: 4px; font-size: 13px; line-height: 1.5; color: var(--taupe); }
  .k3s-tagline { color: var(--bone); }

  /* Days */
  .k3s-days { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; align-items: start; }
  @media (min-width: 720px) { .k3s-days { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (min-width: 1060px) { .k3s-days { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  .k3s-day { border: 1px solid var(--line); border-radius: 14px; overflow: hidden; background: var(--card); scroll-margin-top: 16px;
    transition: border-color 1.2s ease, box-shadow 1.2s ease; }
  /* Arrived by a link straight to this day (knotsss.com/bleko): it glows, then settles. */
  .k3s-day.is-lit { border-color: rgba(239,232,220,0.8); box-shadow: 0 0 0 1px rgba(239,232,220,0.8), 0 18px 48px -18px rgba(239,232,220,0.35); transition-duration: .4s; }
  .k3s-flyer { position: relative; aspect-ratio: 4 / 5; background: #000; border-bottom: 1px solid var(--line); overflow: hidden; }
  .k3s-flyer-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; -webkit-touch-callout: none; user-select: none; }
  .k3s-day-body { padding: 16px 18px 18px; }
  .k3s-date { margin: 0; display: flex; align-items: baseline; gap: 10px; text-transform: uppercase; }
  .k3s-date-wd { font-family: var(--font-body); font-size: 12px; font-weight: 600; letter-spacing: 0.22em; color: var(--taupe); }
  .k3s-date-dm { font-weight: 700; font-size: 30px; line-height: 1; letter-spacing: -0.02em; color: var(--bone); }
  .k3s-day-title { margin: 8px 0 0; font-weight: 700; font-size: 22px; line-height: 1.05; letter-spacing: -0.01em; text-transform: uppercase; color: var(--bone); }

  .k3s-event { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
  /* Arrived by a link straight to this session (knotsss.com/opinions): it glows, then settles. */
  .k3s-event[id] { scroll-margin-top: 28px; border-radius: 2px; outline: 1px solid transparent; outline-offset: 10px; transition: background-color .9s ease, box-shadow .9s ease, outline-color .9s ease; }
  .k3s-event.is-lit { background-color: rgba(239,232,220,0.04); box-shadow: 0 0 0 10px rgba(239,232,220,0.04), 0 18px 48px -18px rgba(239,232,220,0.35); outline-color: rgba(239,232,220,0.8); transition-duration: .4s; }
  .k3s-slot { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 10px; font-weight: 600; letter-spacing: 0.24em; text-transform: uppercase; color: var(--taupe); }
  .k3s-slot-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--bone); }
  /* The sun: full by day, half down at sunset, an outline at night. */
  .k3s-event.is-sunset .k3s-slot-dot { background: linear-gradient(to top, var(--bone) 50%, transparent 50%); box-shadow: inset 0 0 0 1.5px var(--bone); }
  .k3s-event.is-night .k3s-slot-dot { background: transparent; box-shadow: inset 0 0 0 1.5px var(--bone); }
  .k3s-event-title { margin: 7px 0 0; font-family: var(--font-body); font-weight: 600; font-size: 15px; line-height: 1.4; color: var(--bone); }
  .k3s-event-blurb { margin: 3px 0 0; font-size: 13px; line-height: 1.5; color: var(--taupe); }
  .k3s-tag {
    display: inline-block; margin: 10px 0 0; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--line);
    font-size: 10px; font-weight: 600; letter-spacing: 0.18em; text-transform: uppercase; color: var(--bone);
  }
  .k3s-tag.is-paid { background: rgba(239,232,220,0.06); }

  /* Buttons */
  .k3s-btn {
    flex: 1; min-width: 0; height: 50px; padding: 0 16px; border-radius: 999px; cursor: pointer; touch-action: manipulation;
    font-family: var(--font-body); font-weight: 700; font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    transition: transform .15s ease, background-color .2s, opacity .2s;
  }
  .k3s-btn.is-wide { display: block; width: 100%; margin-top: 12px; }
  .k3s-btn.is-primary { background: var(--bone); color: ${BROWN}; border: 1px solid var(--bone); }
  .k3s-btn.is-outline { background: transparent; color: var(--bone); border: 1px solid rgba(239,232,220,0.5); }
  @media (hover: hover) {
    .k3s-btn.is-primary:hover:not(:disabled) { background: #fff; }
    .k3s-btn.is-outline:hover:not(:disabled) { border-color: var(--bone); background: rgba(239,232,220,0.06); }
  }
  .k3s-btn:active:not(:disabled) { transform: scale(0.985); }
  .k3s-btn:focus-visible { outline: 2px solid var(--bone); outline-offset: 3px; }
  .k3s-btn:disabled { background: transparent; color: var(--taupe); border-color: var(--line); cursor: default; }
  .k3s-message { margin: 10px 0 0; font-size: 12px; line-height: 1.5; color: var(--bone); }
  .k3s-rsvp-note { margin: 8px 0 0; font-size: 12px; line-height: 1.5; color: var(--taupe); }

  /* Tickets for the whole day, under its name: what one covers, how many, and the button */
  .k3s-sale { container-type: inline-size; }
  .k3s-sale-text { margin: 8px 0 0; font-size: 13px; line-height: 1.5; color: var(--bone); }
  .k3s-buy { display: flex; gap: 10px; align-items: stretch; margin-top: 12px; }
  /* Not room for the picker and the whole label ("Get tickets · $100") side by side:
     the picker on its own row, then the button, both full width. */
  @container (max-width: 340px) {
    .k3s-buy { flex-direction: column; }
    .k3s-buy .k3s-stepper { justify-content: space-between; }
    .k3s-buy .k3s-btn { flex: none; }
  }
  .k3s-stepper { display: flex; align-items: center; border: 1px solid rgba(239,232,220,0.24); border-radius: 999px; flex-shrink: 0; }
  .k3s-stepper button {
    width: 40px; height: 50px; background: none; border: 0; color: var(--bone); font-size: 20px; cursor: pointer;
    font-family: inherit; touch-action: manipulation; border-radius: 999px;
  }
  .k3s-stepper button:disabled { opacity: 0.3; cursor: default; }
  .k3s-stepper button:focus-visible { outline: 2px solid var(--bone); outline-offset: -4px; }
  .k3s-qty {
    width: 3.2ch; min-width: 26px; padding: 0; border: 0; border-radius: 0; background: transparent; text-align: center;
    font-family: inherit; font-weight: 600; font-size: 16px; font-variant-numeric: tabular-nums; color: var(--bone);
    -moz-appearance: textfield; appearance: textfield; outline: none; caret-color: var(--bone);
  }
  .k3s-qty:focus { border-bottom: 1px solid rgba(239,232,220,0.5); }
  .k3s-qty:disabled { opacity: 0.3; -webkit-text-fill-color: var(--bone); }

  .k3s-sellers { margin-top: 14px; padding: 14px; border-radius: 12px; border: 1px dashed rgba(239,232,220,0.3); }
  .k3s-sellers-label { margin: 0; font-size: 10px; font-weight: 600; letter-spacing: 0.24em; text-transform: uppercase; color: var(--bone); }
  .k3s-sellers-text { margin: 6px 0 0; font-size: 13px; line-height: 1.5; color: var(--taupe); }

  /* What you've booked or RSVP'd, on this device */
  .k3s-stubs { display: grid; gap: 10px; margin-top: 12px; }
  .k3s-stub {
    position: relative; border-radius: 12px; padding: 14px 16px 13px; color: var(--bone);
    background: #35261d; border: 1px solid rgba(239,232,220,0.2);
    -webkit-mask: radial-gradient(circle at 0 62%, transparent 10px, #000 10.5px) left / 51% 100% no-repeat,
                  radial-gradient(circle at 100% 62%, transparent 10px, #000 10.5px) right / 51% 100% no-repeat;
            mask: radial-gradient(circle at 0 62%, transparent 10px, #000 10.5px) left / 51% 100% no-repeat,
                  radial-gradient(circle at 100% 62%, transparent 10px, #000 10.5px) right / 51% 100% no-repeat;
  }
  .k3s-stub.is-fresh { animation: k3sStubIn .9s cubic-bezier(.2,.9,.25,1.2); }
  @keyframes k3sStubIn { from { transform: translateY(24px) rotate(-2deg) scale(.94); opacity: 0; } to { transform: none; opacity: 1; } }
  .k3s-stub-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
  .k3s-stub-label { font-size: 10px; font-weight: 500; letter-spacing: 0.24em; text-transform: uppercase; color: var(--taupe); white-space: nowrap; }
  .k3s-stub-in { font-family: var(--font-display); font-weight: 700; font-size: 19px; line-height: 1; text-transform: uppercase; color: var(--bone); text-align: right; }
  .k3s-stub-grid {
    display: grid; grid-template-columns: 1fr auto; gap: 8px 14px; margin: 12px 0 0; padding-top: 12px;
    border-top: 1px dashed rgba(239,232,220,0.28);
  }
  .k3s-stub-grid div:nth-child(even) { text-align: right; }
  .k3s-stub-grid dt { font-size: 9px; font-weight: 500; letter-spacing: 0.22em; text-transform: uppercase; color: var(--taupe); }
  .k3s-stub-grid dd { margin: 2px 0 0; font-family: var(--font-display); font-weight: 700; font-size: 14px; overflow-wrap: anywhere; color: var(--bone); }
  .k3s-mono { font-family: ui-monospace, Menlo, Consolas, monospace !important; letter-spacing: 0.04em; }
  .k3s-stub-note { margin: 11px 0 0; font-size: 11px; line-height: 1.5; color: var(--taupe); }

  /* 21–24 Dec */
  .k3s-more { margin: 22px 0 0; padding: 16px 18px; border: 1px dashed rgba(239,232,220,0.22); border-radius: 14px; }
  .k3s-more-head { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: 0.2em; text-transform: uppercase; color: var(--taupe); }
  .k3s-more-head span { color: var(--bone); margin-right: 8px; }
  .k3s-more-text { margin: 8px 0 0; font-size: 13px; line-height: 1.5; color: var(--taupe); }
  .k3s-more-link {
    display: inline-block; margin-top: 10px; font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
    color: var(--bone); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px;
  }
  .k3s-more-link:hover { opacity: 0.8; }

  .k3s-footer {
    max-width: 1180px; margin: 0 auto; padding: 8px 20px calc(28px + env(safe-area-inset-bottom, 0px));
    font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase;
  }
  .k3s-footer a { color: var(--taupe); text-decoration: none; }
  .k3s-footer a:hover { color: var(--bone); }

  /* Sheets: the stall payment, and the RSVP form */
  .k3s-sheet-wrap { position: fixed; inset: 0; z-index: 50; display: flex; align-items: flex-end; justify-content: center; }
  .k3s-sheet-backdrop { position: absolute; inset: 0; border: 0; padding: 0; background: rgba(18,12,9,0.8); animation: k3sFade .25s ease; }
  /* Stripe's checkout brown (the account's branding), so the form sits in the sheet without a seam. */
  .k3s-sheet {
    position: relative; width: 100%; max-width: 560px; max-height: 94dvh; display: flex; flex-direction: column;
    background: #2f2014; color: var(--bone); border: 1px solid var(--line); border-bottom: 0;
    border-radius: 18px 18px 0 0; overflow: hidden; animation: k3sUp .38s cubic-bezier(.2,.8,.2,1);
  }
  @media (min-width: 640px) {
    .k3s-sheet-wrap { align-items: center; padding: 24px; }
    .k3s-sheet { border-radius: 16px; border-bottom: 1px solid var(--line); max-height: 90dvh; }
  }
  .k3s-sheet-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--line); }
  .k3s-sheet-title { margin: 0; font-weight: 600; font-size: 12px; line-height: 1.5; letter-spacing: 0.12em; text-transform: uppercase; color: var(--bone); }
  .k3s-sheet-sub { margin: 3px 0 0; font-size: 12px; color: var(--taupe); }
  .k3s-sheet-close {
    width: 40px; height: 40px; border-radius: 50%; border: 1px solid var(--line); background: transparent; color: var(--bone);
    font-size: 24px; line-height: 1; cursor: pointer; flex-shrink: 0;
  }
  .k3s-sheet-body {
    overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain;
    padding: 10px 10px calc(14px + env(safe-area-inset-bottom, 0px)); min-height: 360px;
  }
  .k3s-sheet-body.is-form { min-height: 0; padding: 18px 18px calc(18px + env(safe-area-inset-bottom, 0px)); }

  /* The RSVP form */
  .k3s-form { position: relative; display: grid; gap: 14px; }
  .k3s-field { display: grid; gap: 6px; }
  .k3s-field > span { font-size: 10px; font-weight: 600; letter-spacing: 0.2em; text-transform: uppercase; color: var(--taupe); }
  .k3s-field > span em { font-style: normal; font-weight: 500; letter-spacing: 0.08em; text-transform: none; opacity: 0.75; margin-left: 4px; }
  .k3s-input {
    width: 100%; height: 50px; padding: 0 14px; border-radius: 12px; border: 1px solid rgba(239,232,220,0.24);
    background: rgba(0,0,0,0.18); color: var(--bone); caret-color: var(--bone); outline: none;
    font-family: var(--font-body); font-weight: 500; font-size: 16px;
    transition: border-color .2s;
  }
  .k3s-input::placeholder { color: rgba(214,202,186,0.45); }
  .k3s-input:focus { border-color: var(--bone); }
  .k3s-form .k3s-btn { margin-top: 4px; }
  .k3s-form-error { margin: 0; font-size: 13px; line-height: 1.5; color: var(--bone); }
  .k3s-form-note { margin: 0; font-size: 11px; line-height: 1.5; color: var(--taupe); }
  .k3s-textarea { resize: vertical; min-height: 84px; line-height: 1.45; font-family: inherit; }
  .k3s-choice { border: 0; padding: 0; margin: 0; min-width: 0; }
  .k3s-choice legend { padding: 0; margin-bottom: 8px; font-size: 13px; line-height: 1.45; color: var(--bone); }
  .k3s-choice-row { display: flex; gap: 10px; }
  .k3s-tick {
    flex: 1; display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 46px; cursor: pointer;
    border: 1px solid var(--line); border-radius: 999px; font-size: 14px; color: var(--bone);
  }
  .k3s-tick.is-on { border-color: var(--bone); background: rgba(239,232,220,0.08); }
  .k3s-tick input { width: 18px; height: 18px; margin: 0; accent-color: #efe8dc; }
  .k3s-tick:has(input:focus-visible) { outline: 2px solid var(--bone); outline-offset: 2px; }
  .k3s-hp { position: absolute; left: -10000px; top: auto; width: 1px; height: 1px; overflow: hidden; }

  @keyframes k3sUp { from { transform: translateY(40px); opacity: 0; } to { transform: none; opacity: 1; } }
  @keyframes k3sFade { from { opacity: 0; } to { opacity: 1; } }

  @media (prefers-reduced-motion: reduce) {
    .k3s *, .k3s *::before, .k3s *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
    .k3s-rise { opacity: 1; transform: none; }
  }
`;

export default Knots3rdSpace;
