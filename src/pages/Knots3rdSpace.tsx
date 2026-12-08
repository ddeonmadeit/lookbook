import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { supabase } from "@/integrations/supabase/client";
import KnotsMark from "@/components/KnotsMark";
import { dollars } from "@/lib/nye";
import {
  DAYS,
  K3S,
  SLOTS,
  type K3sAvailability,
  type K3sBooking,
  type K3sDay,
  type K3sEvent,
  type ProductId,
  dayLabel,
  maxPerOrder,
  priceOf,
  saleState,
  saveBooking,
  savedBookings,
} from "@/lib/k3s";

/** The page's dark brown: the KNOTS icon's (cream on brown). */
const BROWN = "#271c15";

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

type Messages = Partial<Record<ProductId, string | null>>;

function Flyer({ day }: { day: K3sDay }) {
  const { weekday, date } = dayLabel(day.date);
  return (
    <div className="k3s-flyer">
      {day.flyer ? (
        <img src={day.flyer} alt={`Flyer for ${weekday} ${date}`} className="k3s-flyer-img" draggable={false} />
      ) : (
        <div className="k3s-flyer-blank" role="img" aria-label={`Flyer for ${weekday} ${date}, coming soon`} />
      )}
    </div>
  );
}

function Stub({ booking, fresh }: { booking: K3sBooking; fresh: boolean }) {
  const stall = booking.product === "stall";
  return (
    <div className={`k3s-stub${fresh ? " is-fresh" : ""}`}>
      <div className="k3s-stub-head">
        <span className="k3s-stub-label">{stall ? "Your stall" : "Your ticket"}</span>
        <span className="k3s-stub-in">{stall ? "Booked" : "You're in"}</span>
      </div>
      <dl className="k3s-stub-grid">
        <div>
          <dt>{stall ? "Brand" : "Name"}</dt>
          <dd>{stall ? booking.brand || booking.name || "Your brand" : booking.name || "Ticket holder"}</dd>
        </div>
        <div>
          <dt>{stall ? "Stall" : "Admits"}</dt>
          <dd>{booking.quantity}</dd>
        </div>
        <div>
          <dt>{stall ? "Instagram" : "Paid"}</dt>
          <dd>{stall ? booking.instagram || "—" : dollars(booking.total)}</dd>
        </div>
        <div>
          <dt>Ref</dt>
          <dd className="k3s-mono">{booking.ref}</dd>
        </div>
      </dl>
      <p className="k3s-stub-note">
        {stall ? "We'll be in touch before the day about setting up." : "Show this screen or give your name at the door."}
      </p>
    </div>
  );
}

/**
 * Knots 3rd Space: a week at 83 Oxford St. One card per day, each with its
 * flyer and what's on, day and night. Party tickets and brand stalls are paid
 * for right here, in Stripe's form; everything else is free.
 */
const Knots3rdSpace = () => {
  const [availability, setAvailability] = useState<K3sAvailability | null>(null);
  const [failed, setFailed] = useState(false);
  const [quantity, setQuantity] = useState(1);
  // What's typed in the quantity box while it's being edited (it may be empty mid-edit).
  const [qtyText, setQtyText] = useState<string | null>(null);
  const [starting, setStarting] = useState<ProductId | null>(null);
  const [confirming, setConfirming] = useState<ProductId | null>(null);
  const [messages, setMessages] = useState<Messages>({});
  const [session, setSession] = useState<Session | null>(null);
  const [bookings, setBookings] = useState<K3sBooking[]>(() => savedBookings());
  const [freshRef, setFreshRef] = useState<string | null>(null);
  const stubRefs = useRef<Partial<Record<ProductId, HTMLDivElement | null>>>({});

  const say = (product: ProductId, message: string | null) => setMessages((m) => ({ ...m, [product]: message }));

  // Page identity: its own title, brown browser chrome, and the page scrolls as the document
  // itself, which is smoother on phones (the rest of the site scrolls inside a fixed box).
  useEffect(() => {
    const prevTitle = document.title;
    document.title = `${K3S.name} — ${K3S.venue} · ${K3S.datesShort}`;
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
  }, []);

  const refresh = useCallback(async () => {
    const { data, error } = await k3s<K3sAvailability>({ action: "availability" });
    if (error || !data?.products) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setAvailability(data);
  }, []);

  // What's on sale, kept fresh while the page is open and on screen.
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

  const limit = maxPerOrder(availability, "bleko");
  useEffect(() => {
    if (quantity > limit) setQuantity(limit);
  }, [limit, quantity]);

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
            say(booking.product, null);
            setTimeout(() => stubRefs.current[booking.product]?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
            refresh();
            return;
          }
          if (data?.status === "expired") break;
          await new Promise((r) => setTimeout(r, 1500));
        }
        const where: ProductId = product ?? "bleko";
        say(where, "We couldn't confirm that payment yet. If you were charged, you're booked — reload this page in a minute.");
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
    const qty = product === "stall" ? 1 : quantity;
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
    setSession((s) => {
      // Give the places back now rather than when the payment form times out.
      if (s) k3s({ action: "release", session_id: s.sessionId }).then(() => refresh());
      return null;
    });
  }, [refresh]);

  // The page behind the payment sheet stays put.
  useEffect(() => {
    document.documentElement.classList.toggle("k3s-locked", Boolean(session));
  }, [session]);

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
    if (!session) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeSheet();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, closeSheet]);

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

  const blekoState = saleState(availability, failed, "bleko");
  const stallState = saleState(availability, failed, "stall");
  const blekoPrice = priceOf(availability, "bleko");
  const stallPrice = priceOf(availability, "stall");
  const mine = (product: ProductId) => bookings.filter((b) => b.product === product);

  const ticketLabel =
    blekoState === "sold-out"
      ? "Sold out"
      : blekoState === "closed"
        ? "Sales closed"
        : blekoState === "unavailable"
          ? "On sale soon"
          : confirming === "bleko"
            ? "Confirming…"
            : starting === "bleko"
              ? "Opening…"
              : `${mine("bleko").length ? "Buy more" : "Get tickets"} · ${dollars(blekoPrice * quantity)}`;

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

  const tickets = (
    <div className="k3s-sale" data-product="bleko">
      <p className="k3s-tag is-paid">{dollars(blekoPrice)} entry · tickets</p>
      {mine("bleko").length > 0 && (
        <div className="k3s-stubs" ref={(el) => {
            stubRefs.current.bleko = el;
          }}>
          {mine("bleko").map((b) => (
            <Stub key={b.ref} booking={b} fresh={b.ref === freshRef} />
          ))}
        </div>
      )}
      <div className="k3s-buy">
        {blekoState === "on-sale" && (
          <div className="k3s-stepper" role="group" aria-label="Number of tickets">
            <button type="button" onClick={() => setQuantity((q) => Math.max(1, q - 1))} disabled={quantity <= 1} aria-label="One fewer ticket">
              −
            </button>
            <input
              className="k3s-qty"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-label="Number of tickets"
              value={qtyText ?? String(quantity)}
              onFocus={(e) => {
                setQtyText(String(quantity));
                e.currentTarget.select();
              }}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 3);
                setQtyText(digits);
                const n = Number(digits);
                if (n >= 1) setQuantity(Math.min(limit, n));
              }}
              onBlur={() => setQtyText(null)}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            <button type="button" onClick={() => setQuantity((q) => Math.min(limit, q + 1))} disabled={quantity >= limit} aria-label="One more ticket">
              +
            </button>
          </div>
        )}
        <button
          type="button"
          className="k3s-btn is-primary"
          onClick={() => start("bleko")}
          disabled={blekoState !== "on-sale" || Boolean(starting || confirming)}
        >
          {ticketLabel}
        </button>
      </div>
      {messages.bleko && (
        <p className="k3s-message" role="alert">
          {messages.bleko}
        </p>
      )}
    </div>
  );

  const stalls = (
    <div className="k3s-sellers" data-product="stall">
      <p className="k3s-sellers-label">For brands</p>
      <p className="k3s-sellers-text">
        Got a Sydney clothing brand? Book a stall for the day: {dollars(stallPrice)}, one stall per booking.
      </p>
      {mine("stall").length > 0 && (
        <div className="k3s-stubs" ref={(el) => {
            stubRefs.current.stall = el;
          }}>
          {mine("stall").map((b) => (
            <Stub key={b.ref} booking={b} fresh={b.ref === freshRef} />
          ))}
        </div>
      )}
      <button
        type="button"
        className="k3s-btn is-outline"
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

  const eventRow = (e: K3sEvent) => (
    <section key={`${e.slot}-${e.title}`} className={`k3s-event is-${e.slot}`}>
      <p className="k3s-slot">
        <span className="k3s-slot-dot" aria-hidden />
        {SLOTS[e.slot]}
        {e.time ? ` · ${e.time}` : ""}
      </p>
      <h3 className="k3s-event-title">{e.title}</h3>
      {e.blurb && <p className="k3s-event-blurb">{e.blurb}</p>}
      {e.entry === "free" ? <p className="k3s-tag">Free entry</p> : tickets}
      {e.stalls && stalls}
    </section>
  );

  const sheetTitle =
    session?.product === "stall"
      ? "Pop-up stall · Sun 20 Dec"
      : `KNOTS X BLEKO · ${session?.quantity ?? 1} ${session?.quantity === 1 ? "ticket" : "tickets"}`;

  return (
    <div className="k3s">
      <style>{STYLE}</style>

      <header className="k3s-header">
        <Link to="/" className="k3s-home" aria-label="KNOTS — home">
          <KnotsMark className="k3s-home-mark" />
        </Link>
        <span className="k3s-header-meta">{K3S.datesShort}</span>
      </header>

      <main className="k3s-main">
        <section className="k3s-hero">
          <h1 className="k3s-title k3s-rise" style={{ "--i": 0 } as CSSProperties}>
            <span>Knots</span>
            <span>3rd Space</span>
          </h1>
          <p className="k3s-sub k3s-rise" style={{ "--i": 1 } as CSSProperties}>
            <a className="k3s-venue" href={K3S.mapsUrl} target="_blank" rel="noopener noreferrer">
              {K3S.venue}
            </a>
            <span>{K3S.dates}</span>
            <span className="k3s-tagline">Art, music and local brands, day and night</span>
            <span className="k3s-tagline k3s-motto">“For the community”</span>
          </p>
        </section>

        <div className="k3s-days">
          {DAYS.map((day, i) => {
            const { weekday, date } = dayLabel(day.date);
            return (
              <article key={day.date} className="k3s-day k3s-rise" style={{ "--i": i + 2 } as CSSProperties} aria-label={`${weekday} ${date}`}>
                <Flyer day={day} />
                <div className="k3s-day-body">
                  <h2 className="k3s-date">
                    <span className="k3s-date-wd">{weekday}</span>{" "}
                    <span className="k3s-date-dm">{date}</span>
                  </h2>
                  {day.events.map(eventRow)}
                </div>
              </article>
            );
          })}
        </div>

        <p className="k3s-more k3s-rise" style={{ "--i": DAYS.length + 2 } as CSSProperties}>
          <span>{K3S.more}</span> More to be announced
        </p>
      </main>

      <footer className="k3s-footer">
        <a href={K3S.mapsUrl} target="_blank" rel="noopener noreferrer">
          {K3S.venue} · Directions
        </a>
      </footer>

      {session && checkoutOptions && (
        <div className="k3s-sheet-wrap" role="dialog" aria-modal="true" aria-label={session.product === "stall" ? "Book your stall" : "Pay for your tickets"}>
          <button type="button" className="k3s-sheet-backdrop" aria-label="Close" onClick={closeSheet} />
          <div className="k3s-sheet">
            <div className="k3s-sheet-head">
              <div>
                <p className="k3s-sheet-title">{sheetTitle}</p>
                <p className="k3s-sheet-sub">
                  {dollars(session.total)} AUD · {session.product === "stall" ? "add your brand below" : "held for 30 minutes"}
                </p>
              </div>
              <button type="button" className="k3s-sheet-close" onClick={closeSheet} aria-label="Close">
                ×
              </button>
            </div>
            <div className="k3s-sheet-body">
              <EmbeddedCheckoutProvider stripe={stripeFor(session.publishableKey)} options={checkoutOptions}>
                <EmbeddedCheckout />
              </EmbeddedCheckoutProvider>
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
    background: ${BROWN}; color: var(--bone);
    font-family: var(--font-body);
    padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
    -webkit-font-smoothing: antialiased;
  }
  .k3s h1, .k3s h2, .k3s h3 { font-family: var(--font-display); }

  .k3s-header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 18px 20px 6px; max-width: 1180px; margin: 0 auto;
  }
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
  .k3s-title {
    margin: 0; font-weight: 700; text-transform: uppercase; color: var(--bone);
    font-size: clamp(44px, 15vw, 132px); line-height: 0.86; letter-spacing: -0.035em;
  }
  .k3s-title span { display: block; }
  .k3s-sub { margin: 16px 0 0; display: grid; gap: 4px; font-size: 13px; line-height: 1.5; color: var(--taupe); }
  .k3s-venue { color: var(--bone); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; width: fit-content; }
  .k3s-venue:hover { opacity: 0.8; }
  .k3s-tagline { color: var(--bone); }
  .k3s-motto { margin-top: 10px; }

  /* Days */
  .k3s-days { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; align-items: start; }
  @media (min-width: 720px) { .k3s-days { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (min-width: 1060px) { .k3s-days { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  .k3s-day { border: 1px solid var(--line); border-radius: 14px; overflow: hidden; background: var(--card); }
  .k3s-flyer { position: relative; aspect-ratio: 4 / 5; background: #000; border-bottom: 1px solid var(--line); overflow: hidden; }
  .k3s-flyer-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; -webkit-touch-callout: none; user-select: none; }
  .k3s-flyer-blank { position: absolute; inset: 0; background: #000; }
  .k3s-day-body { padding: 16px 18px 18px; }
  .k3s-date { margin: 0; display: flex; align-items: baseline; gap: 10px; text-transform: uppercase; }
  .k3s-date-wd { font-family: var(--font-body); font-size: 12px; font-weight: 600; letter-spacing: 0.22em; color: var(--taupe); }
  .k3s-date-dm { font-weight: 700; font-size: 30px; line-height: 1; letter-spacing: -0.02em; color: var(--bone); }

  .k3s-event { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
  .k3s-slot { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 10px; font-weight: 600; letter-spacing: 0.24em; text-transform: uppercase; color: var(--taupe); }
  .k3s-slot-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--bone); }
  /* The sun: full by day, half down at sunset, an outline at night. */
  .k3s-event.is-sunset .k3s-slot-dot { background: linear-gradient(to top, var(--bone) 50%, transparent 50%); box-shadow: inset 0 0 0 1.5px var(--bone); }
  .k3s-event.is-night .k3s-slot-dot { background: transparent; box-shadow: inset 0 0 0 1.5px var(--bone); }
  .k3s-event-title { margin: 7px 0 0; font-weight: 700; font-size: 20px; line-height: 1.1; letter-spacing: -0.005em; text-transform: uppercase; color: var(--bone); }
  .k3s-event-blurb { margin: 6px 0 0; font-size: 13px; line-height: 1.5; color: var(--taupe); }
  .k3s-tag {
    display: inline-block; margin: 10px 0 0; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--line);
    font-size: 10px; font-weight: 600; letter-spacing: 0.18em; text-transform: uppercase; color: var(--bone);
  }
  .k3s-tag.is-paid { background: rgba(239,232,220,0.06); }

  /* Buying */
  .k3s-buy { display: flex; gap: 10px; align-items: stretch; margin-top: 12px; }
  .k3s-stepper { display: flex; align-items: center; border: 1px solid rgba(239,232,220,0.24); border-radius: 999px; flex-shrink: 0; }
  .k3s-stepper button {
    width: 40px; height: 50px; background: none; border: 0; color: var(--bone); font-size: 20px; cursor: pointer;
    font-family: inherit; touch-action: manipulation;
  }
  .k3s-stepper button:disabled { opacity: 0.3; cursor: default; }
  .k3s-qty {
    width: 3.2ch; min-width: 26px; padding: 0; border: 0; background: transparent; text-align: center;
    font-family: inherit; font-weight: 600; font-size: 16px; font-variant-numeric: tabular-nums; color: var(--bone);
    -moz-appearance: textfield; appearance: textfield; outline: none; caret-color: var(--bone);
  }
  .k3s-qty:focus { border-bottom: 1px solid rgba(239,232,220,0.5); }
  .k3s-btn {
    flex: 1; min-width: 0; height: 50px; padding: 0 16px; border-radius: 999px; cursor: pointer; touch-action: manipulation;
    font-family: var(--font-body); font-weight: 700; font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    transition: transform .15s ease, background-color .2s, opacity .2s;
  }
  .k3s-btn.is-primary { background: var(--bone); color: ${BROWN}; border: 1px solid var(--bone); }
  .k3s-btn.is-outline { width: 100%; margin-top: 12px; background: transparent; color: var(--bone); border: 1px solid rgba(239,232,220,0.5); }
  @media (hover: hover) {
    .k3s-btn.is-primary:hover:not(:disabled) { background: #fff; }
    .k3s-btn.is-outline:hover:not(:disabled) { border-color: var(--bone); background: rgba(239,232,220,0.06); }
  }
  .k3s-btn:active:not(:disabled) { transform: scale(0.985); }
  .k3s-btn:focus-visible { outline: 2px solid var(--bone); outline-offset: 3px; }
  .k3s-btn:disabled { background: transparent; color: var(--taupe); border-color: var(--line); cursor: default; }
  .k3s-message { margin: 10px 0 0; font-size: 12px; line-height: 1.5; color: var(--bone); }

  .k3s-sellers { margin-top: 14px; padding: 14px; border-radius: 12px; border: 1px dashed rgba(239,232,220,0.3); }
  .k3s-sellers-label { margin: 0; font-size: 10px; font-weight: 600; letter-spacing: 0.24em; text-transform: uppercase; color: var(--bone); }
  .k3s-sellers-text { margin: 6px 0 0; font-size: 13px; line-height: 1.5; color: var(--taupe); }

  /* What you bought, on this device */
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
  .k3s-stub-label { font-size: 10px; font-weight: 500; letter-spacing: 0.24em; text-transform: uppercase; color: var(--taupe); }
  .k3s-stub-in { font-family: var(--font-display); font-weight: 700; font-size: 19px; line-height: 1; text-transform: uppercase; color: var(--bone); }
  .k3s-stub-grid {
    display: grid; grid-template-columns: 1fr auto; gap: 8px 14px; margin: 12px 0 0; padding-top: 12px;
    border-top: 1px dashed rgba(239,232,220,0.28);
  }
  .k3s-stub-grid div:nth-child(even) { text-align: right; }
  .k3s-stub-grid dt { font-size: 9px; font-weight: 500; letter-spacing: 0.22em; text-transform: uppercase; color: var(--taupe); }
  .k3s-stub-grid dd { margin: 2px 0 0; font-family: var(--font-display); font-weight: 700; font-size: 14px; overflow-wrap: anywhere; color: var(--bone); }
  .k3s-mono { font-family: ui-monospace, Menlo, Consolas, monospace !important; letter-spacing: 0.04em; }
  .k3s-stub-note { margin: 11px 0 0; font-size: 11px; line-height: 1.5; color: var(--taupe); }

  .k3s-more {
    margin: 22px 0 0; padding: 16px 18px; border: 1px dashed rgba(239,232,220,0.22); border-radius: 14px;
    font-size: 11px; font-weight: 600; letter-spacing: 0.2em; text-transform: uppercase; color: var(--taupe);
  }
  .k3s-more span { color: var(--bone); margin-right: 8px; }

  .k3s-footer {
    max-width: 1180px; margin: 0 auto; padding: 8px 20px calc(28px + env(safe-area-inset-bottom, 0px));
    font-size: 11px; letter-spacing: 0.16em; text-transform: uppercase;
  }
  .k3s-footer a { color: var(--taupe); text-decoration: none; }
  .k3s-footer a:hover { color: var(--bone); }

  /* Payment sheet */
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
  @keyframes k3sUp { from { transform: translateY(40px); opacity: 0; } to { transform: none; opacity: 1; } }
  @keyframes k3sFade { from { opacity: 0; } to { opacity: 1; } }

  @media (prefers-reduced-motion: reduce) {
    .k3s *, .k3s *::before, .k3s *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
    .k3s-rise { opacity: 1; transform: none; }
  }
`;

export default Knots3rdSpace;
