import { useEffect, lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { useCartSync } from "@/hooks/useCartSync";
import { usePageTracking } from "@/hooks/usePageTracking";
import { useAdminSession } from "@/hooks/useAdminSession";
import { useSettingsStore } from "@/stores/settingsStore";
import { useAdminThemeStore } from "@/stores/adminThemeStore";
import Index from "./pages/Index";
import ComingSoon from "./pages/ComingSoon";
import { StoreOpenContext } from "@/lib/storeOpen";
import loadingSpinner from "@/assets/loading-spinner.gif";

// Route-level code splitting: shoppers landing on / (or the coming-soon gate)
// only download what those views need; heavier pages (product detail, admin
// dashboard, checkout) load on demand.
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const About = lazy(() => import("./pages/About"));
const Contact = lazy(() => import("./pages/Contact"));
const Checkout = lazy(() => import("./pages/Checkout"));
const CheckoutSuccess = lazy(() => import("./pages/CheckoutSuccess"));
const AdminLogin = lazy(() => import("./pages/admin/AdminLogin"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const RequireAdmin = lazy(() => import("./pages/admin/RequireAdmin"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Nye = lazy(() => import("./pages/Nye"));
const Knots3rdSpace = lazy(() => import("./pages/Knots3rdSpace"));

// Matches the loading state the pages themselves show, so a route chunk
// loading looks no different from a page loading its data.
const RouteFallback = () => (
  <div className="h-full bg-background flex items-center justify-center">
    <img src={loadingSpinner} alt="Loading" className="w-16 h-16 object-contain" />
  </div>
);

const queryClient = new QueryClient();

/** Point the page's app manifest, home-screen icon and name at the admin app; returns an undo. */
function applyAdminAppIdentity(): () => void {
  const base = import.meta.env.BASE_URL;
  const swaps: Array<() => void> = [];
  const set = (selector: string, create: () => HTMLElement, attr: string, value: string) => {
    let el = document.head.querySelector<HTMLElement>(selector);
    const created = !el;
    if (!el) {
      el = create();
      document.head.appendChild(el);
    }
    const before = el.getAttribute(attr);
    el.setAttribute(attr, value);
    const node = el;
    swaps.push(() => (created ? node.remove() : before === null ? node.removeAttribute(attr) : node.setAttribute(attr, before)));
  };
  const link = (rel: string) => () => Object.assign(document.createElement("link"), { rel });
  const meta = (name: string) => () => Object.assign(document.createElement("meta"), { name });
  set('link[rel="manifest"]', link("manifest"), "href", `${base}admin.webmanifest`);
  set('link[rel="apple-touch-icon"]', link("apple-touch-icon"), "href", `${base}admin-apple-touch-icon.png`);
  set('meta[name="apple-mobile-web-app-title"]', meta("apple-mobile-web-app-title"), "content", "KNOTS Admin");
  return () => swaps.reverse().forEach((undo) => undo());
}

// While site_mode is "coming_soon", every route except /admin (so the owner
// can still log in, manage products, and flip the switch) shows the
// countdown/early-access page instead of the real storefront. A logged-in
// admin session also bypasses the gate on public routes — lets the owner
// preview the live site from their own browser without exposing it to
// anyone else, who still needs a valid login to see past the gate.
const SiteGate = () => {
  usePageTracking();
  const siteMode = useSettingsStore((s) => s.siteMode);
  const adminTheme = useAdminThemeStore((s) => s.theme);
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith("/admin");
  // The unlisted NYE ticket page is open to anyone with the link, gate or no
  // gate. Nothing links to it (it has the site's menu, like every page).
  const isNye = /^\/nye\/?$/.test(location.pathname);
  // Knots 3rd Space (the week at 83 Oxford St) is public too, and searchable — and so are its
  // short links: /bleko (straight to the BLEKO night's RSVP) and /opinions (Unpopular Opinions Night).
  const isK3s = /^\/(knots-3rd-space|bleko|opinions)\/?$/.test(location.pathname);
  // Only worth checking while actually gated — once live, this never gates
  // anything, so skip the auth lookup entirely for ordinary shoppers.
  const isGated = siteMode === "coming_soon" && !isAdminRoute && !isNye && !isK3s;
  const { hasSession, checked } = useAdminSession();

  // Dark mode is an admin-only preference. Applied here — a single stable
  // component that's never itself lazy-loaded/unmounted — rather than inside
  // the lazy-loaded admin pages, so it can't be left in a stale state by a
  // Suspense/lazy remount race. The public storefront never gets the class.
  useEffect(() => {
    document.documentElement.classList.toggle("dark", isAdminRoute && adminTheme === "dark");
  }, [isAdminRoute, adminTheme]);
  // Lets admin-only CSS (e.g. toasts clearing the phone tab bar) target the dashboard,
  // and makes "Add to Home Screen" on an admin page install a separate
  // "KNOTS Admin" app that opens straight to the dashboard (not the shop).
  useEffect(() => {
    document.documentElement.classList.toggle("admin-app", isAdminRoute);
    if (isAdminRoute) return applyAdminAppIdentity();
  }, [isAdminRoute]);

  // Whether this visitor can get into the store (for the site's menu, which leaves out the
  // store's pages while they'd only show the countdown).
  const storeOpen = siteMode !== "coming_soon" || (checked && hasSession);

  if (isGated && !(checked && hasSession)) {
    return (
      <StoreOpenContext.Provider value={storeOpen}>
        <ComingSoon />
      </StoreOpenContext.Provider>
    );
  }

  return (
    <StoreOpenContext.Provider value={storeOpen}>
      <Suspense
        fallback={
          isNye || isK3s ? <div className={`fixed inset-0 ${isK3s ? "bg-[#271c15]" : "bg-black"}`} /> : <RouteFallback />
        }
      >
        <Routes>
          <Route path="/" element={<Index />} />
          <Route path="/about" element={<About />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/product/:handle" element={<ProductDetail />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/checkout/success" element={<CheckoutSuccess />} />
          <Route path="/nye" element={<Nye />} />
          <Route path="/knots-3rd-space" element={<Knots3rdSpace />} />
          <Route path="/bleko" element={<Knots3rdSpace focus="bleko" />} />
          <Route path="/opinions" element={<Knots3rdSpace focus="opinions" />} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route
            path="/admin"
            element={
              <RequireAdmin>
                <AdminDashboard />
              </RequireAdmin>
            }
          />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </StoreOpenContext.Provider>
  );
};

const AppContent = () => {
  const loadSettings = useSettingsStore((s) => s.load);
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);
  useCartSync();
  // Respect Vite's base path so the app works under a subpath (e.g. GitHub Pages /lookbook/).
  const basename = import.meta.env.BASE_URL.replace(/\/$/, "");
  return (
    <BrowserRouter basename={basename}>
      <SiteGate />
    </BrowserRouter>
  );
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <AppContent />
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
