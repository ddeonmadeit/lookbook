import { useContext, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { Plus, X } from "lucide-react";
// The rotating KNOTS mark (the countdown's): dark brown on light backgrounds, cream on dark ones.
import logoBrown from "@/assets/logo-brown.gif";
import logoCream from "@/assets/logo-cream.gif";
import { useUIStore } from "@/stores/uiStore";
import { StoreOpenContext } from "@/lib/storeOpen";

export type SitePage = "store" | "nye" | "3rd-space" | "about" | "contact";

const PAGES: Array<{ id: SitePage; to: string; label: string; storeOnly?: boolean }> = [
  { id: "store", to: "/", label: "Store" },
  // KNOTS NYE, 31 December (knotsss.com/nye).
  { id: "nye", to: "/nye", label: "NYE" },
  // Knots 3rd Space, the week at 83 Oxford St (shows as "3RD SPACE").
  { id: "3rd-space", to: "/knots-3rd-space", label: "3rd Space" },
  { id: "about", to: "/about", label: "About", storeOnly: true },
  { id: "contact", to: "/contact", label: "Contact", storeOnly: true },
];

/** Which menu item an address is (product pages and checkout count as the store). */
function pageAt(path: string): SitePage | null {
  if (/^\/nye\/?$/.test(path)) return "nye";
  if (/^\/(knots-3rd-space|bleko|opinions)\/?$/.test(path)) return "3rd-space";
  if (/^\/about\/?$/.test(path)) return "about";
  if (/^\/contact\/?$/.test(path)) return "contact";
  if (path === "/" || /^\/(product|checkout)(\/|$)/.test(path)) return "store";
  return null;
}

const PANEL_ID = "site-menu";

/** The button that last opened the menu: focus goes back to it when the menu closes. */
let opener: HTMLElement | null = null;

/** The menu's colours: the store's cream, or the 3rd Space page's dark brown (its #271c15 and cream text). */
const TONES = {
  cream: {
    panel: "bg-background border-border",
    logo: logoBrown,
    close: "text-foreground hover:text-muted-foreground",
    here: "text-foreground",
    other: "text-muted-foreground hover:text-foreground",
  },
  brown: {
    panel: "bg-[#271c15] border-[rgba(239,232,220,0.14)]",
    logo: logoCream,
    close: "text-[#efe8dc] hover:text-[rgba(239,232,220,0.7)]",
    here: "text-[#efe8dc]",
    other: "text-[rgba(239,232,220,0.55)] hover:text-[#efe8dc]",
  },
} as const;
export type MenuTone = keyof typeof TONES;

/** The store's button: top left, fixed. Other pages pass their own class to fit their header. */
const CORNER =
  "fixed top-[env(safe-area-inset-top)] left-0 z-[60] ml-5 h-[56px] w-8 flex items-center justify-center text-foreground hover:text-muted-foreground transition-colors";

/** The "+" that opens the site's menu. While the menu's open, its own close button takes its place. */
export function SiteMenuButton({ className = CORNER, hidden = false }: { className?: string; hidden?: boolean }) {
  const { menuOpen, setMenuOpen } = useUIStore();
  return (
    <button
      type="button"
      onClick={(e) => {
        opener = e.currentTarget;
        setMenuOpen(true);
      }}
      className={`${className}${hidden ? " hidden" : menuOpen ? " invisible" : ""}`}
      aria-label="Open menu"
      aria-expanded={menuOpen}
      aria-controls={PANEL_ID}
    >
      <Plus className="h-4 w-4" aria-hidden />
    </button>
  );
}

/**
 * The site's menu, the same on every page: it slides in from the left over the dimmed page.
 * Escape, the ×, a tap outside or going to another page close it. `current` says which item
 * this page is when its address doesn't (the countdown stands in for every page it covers).
 */
export function SiteMenuPanel({ current, tone = "cream" }: { current?: SitePage | null; tone?: MenuTone }) {
  const { menuOpen, setMenuOpen, cartOpen } = useUIStore();
  const colours = TONES[tone];
  const storeOpen = useContext(StoreOpenContext);
  const { pathname } = useLocation();
  const here = current === undefined ? pageAt(pathname) : current;
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // When both the menu and the cart are open, they split the screen.
  const isSplit = menuOpen && cartOpen;

  // A new page starts with it closed (also after back/forward).
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname, setMenuOpen]);

  // Open: focus moves into it and stays there (Tab cycles), Escape closes it.
  // Closed: focus goes back to what opened it.
  useEffect(() => {
    if (!menuOpen) return;
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return setMenuOpen(false);
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll<HTMLElement>("a[href], button")];
      const [first, last] = [items[0], items[items.length - 1]];
      if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [menuOpen, setMenuOpen]);

  const pages = PAGES.filter((p) => storeOpen || !p.storeOnly);

  return createPortal(
    <>
      {menuOpen && <div className="fixed inset-0 z-[54] bg-black/80" onClick={() => setMenuOpen(false)} aria-hidden />}
      <div
        ref={panelRef}
        id={PANEL_ID}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className={`fixed left-0 top-0 bottom-0 z-[55] border-r ${colours.panel} p-8 pt-[env(safe-area-inset-top)] ${
          isSplit ? "w-1/2" : "w-64"
        } ${menuOpen ? "visible translate-x-0" : "invisible -translate-x-full"}`}
        // Shown at once when opening; hidden (out of reach of Tab and screen readers) once it's slid away.
        style={{
          transition: `transform 300ms ease-out, width 300ms ease-out${menuOpen ? "" : ", visibility 0s linear 300ms"}`,
        }}
      >
        <button
          ref={closeRef}
          type="button"
          onClick={() => setMenuOpen(false)}
          className={`absolute top-[env(safe-area-inset-top)] left-0 ml-5 h-[56px] w-8 flex items-center justify-center transition-colors ${colours.close}`}
          aria-label="Close menu"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
        <div className="pt-20">
          <div className="flex items-center gap-3 mb-10">
            <img src={colours.logo} alt="Knots" className="h-10 w-auto" />
          </div>
          <nav aria-label="Site" className="flex flex-col gap-5">
            {pages.map((p) => (
              <Link
                key={p.id}
                to={p.to}
                onClick={() => setMenuOpen(false)}
                aria-current={here === p.id ? "page" : undefined}
                className={`text-sm font-body font-medium tracking-[0.15em] uppercase transition-colors ${
                  here === p.id ? colours.here : colours.other
                }`}
              >
                {p.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </>,
    document.body,
  );
}

/** The button and the menu together, for a page with no other menu. */
export function SiteMenu({ className, current, tone }: { className?: string; current?: SitePage | null; tone?: MenuTone }) {
  return (
    <>
      <SiteMenuButton className={className} />
      <SiteMenuPanel current={current} tone={tone} />
    </>
  );
}
