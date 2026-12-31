import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
// Base path: "/" for custom hosts (Vercel/Netlify/etc.), "/lookbook/" for
// GitHub Pages project sites. Set via the VITE_BASE env var at build time.
const BASE = process.env.VITE_BASE || "/";

/**
 * The unlisted /nye ticket page gets its own copy of index.html, at
 * nye/index.html. That makes the link a real page (a 200 rather than GitHub
 * Pages' 404 fallback), gives it its own preview when it's shared, and tells
 * search engines never to list it.
 */
interface EventPage {
  /** Served from knotsss.com/<dir>/ */
  dir: string;
  title: string;
  description: string;
  /** The link-preview image, in public/<dir>/ — or from the site's root when it starts with "/". */
  image: string;
  /** Kept out of search engines. (Every page has the site's tab icon, favicon.ico, from index.html.) */
  noindex?: boolean;
  /**
   * The page's background, when it isn't black: also the browser bar's colour, and
   * painted before the app starts (only while #root is still empty, so it never
   * outlives the first render or follows a visitor to the rest of the site).
   */
  background?: string;
}

/**
 * A page with its own HTML file (<dir>/index.html), so a link to it loads with
 * the right title, description and link preview (chat apps and search engines
 * don't run the app), even though the app is a single page underneath.
 */
function eventPage(page: EventPage): Plugin {
  const site = "https://knotsss.com";
  const url = `${site}/${page.dir}`;
  const image = page.image.startsWith("/") ? `${site}${page.image}` : `${site}/${page.dir}/${page.image}`;
  const meta = (attr: "name" | "property", key: string, value: string) =>
    (html: string) => {
      const tag = `<meta ${attr}="${key}" content="${value}">`;
      const re = new RegExp(`<meta ${attr}="${key}"[^>]*>`);
      return re.test(html) ? html.replace(re, tag) : html.replace("</head>", `  ${tag}\n</head>`);
    };
  return {
    name: `event-page-${page.dir}`,
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const index = bundle["index.html"];
      if (!index || index.type !== "asset") return;
      let html = String(index.source).replace(/<title>[^<]*<\/title>/, `<title>${page.title}</title>`);
      for (const edit of [
        ...(page.noindex ? [meta("name", "robots", "noindex, nofollow")] : []),
        meta("name", "description", page.description),
        meta("name", "theme-color", page.background ?? "#000000"),
        meta("property", "og:title", page.title),
        meta("property", "og:description", page.description),
        meta("property", "og:url", url),
        meta("property", "og:image", image),
        meta("name", "twitter:title", page.title),
        meta("name", "twitter:description", page.description),
        meta("name", "twitter:image", image),
      ]) {
        html = edit(html);
      }
      html = html.replace(/\s*<meta name="twitter:site"[^>]*>/, "");
      if (page.background) {
        const paint = `html:has(#root:empty), html:has(#root:empty) body { background: ${page.background}; }`;
        html = html.replace("</head>", `  <style>${paint}</style>\n</head>`);
      }
      // One address for search engines to list.
      if (!page.noindex) html = html.replace("</head>", `  <link rel="canonical" href="${url}" />\n</head>`);
      this.emitFile({ type: "asset", fileName: `${page.dir}/index.html`, source: html });
    },
  };
}

/** The unlisted NYE ticket page. */
const nyePage = () =>
  eventPage({
    dir: "nye",
    title: "KNOTS — NYE Rooftop Party",
    description: "Rooftop party · 175 Cathedral St, Woolloomooloo · 31.12.2026, 6pm–1am.",
    // ?v= changes with the flyer, so chat apps fetch the new preview instead of a cached one.
    image: "og.png?v=2",
    noindex: true,
  });

/** Knots 3rd Space: the week at 83 Oxford St. Public and searchable. */
const k3sPage = () =>
  eventPage({
    dir: "knots-3rd-space",
    title: "Knots 3rd Space — 83 Oxford St, Sydney · 18–24 Dec",
    description:
      "A week of art, music and local brands at 83 Oxford St, Sydney, 18–24 December 2026: live art, live music, an art exhibition and a paint & sip ($10 covers both), the atlantisonajetski listening party (free with an RSVP), the BLEKO Takeover (free with an RSVP by 4pm on the day, then $15), a local brands market and Unpopular Opinions Night ($9 online, $15 at the door).",
    image: "og.png",
    background: "#271c15",
  });

/**
 * knotsss.com/bleko: the short link straight to the BLEKO Takeover's RSVP. The same page as
 * Knots 3rd Space (scrolled to that night), with its own preview for when it's shared.
 */
const blekoPage = () =>
  eventPage({
    dir: "bleko",
    title: "BLEKO Takeover · RSVP — Knots 3rd Space",
    description: "Sat 19 Dec, 8pm–2am at 83 Oxford St, Sydney: DJs, performances and drinks. Free with an RSVP by 4pm on the day, then $15 tickets.",
    image: "/knots-3rd-space/og.png",
    background: "#271c15",
  });

/**
 * knotsss.com/opinions: the short link straight to Unpopular Opinions Night (its tickets, and the
 * form to be a presenter). The same page as Knots 3rd Space, opened on that night.
 */
const opinionsPage = () =>
  eventPage({
    dir: "opinions",
    title: "Unpopular Opinions Night — Knots 3rd Space",
    description: "Sun 20 Dec, 6pm–12am at 83 Oxford St, Sydney, hosted by Daniel Ngabz. $9 tickets online until 6pm, then $15 at the door. Want to present? Apply on the page.",
    image: "/knots-3rd-space/og.png",
    background: "#271c15",
  });

export default defineConfig(({ mode }) => ({
  base: BASE,
  build: {
    // Fonts are always their own files, however small: the security policy in index.html lets fonts load
    // from this site only, which rules out fonts tucked inside the stylesheet.
    assetsInlineLimit: (file: string) => (file.endsWith(".woff2") ? false : undefined),
    rollupOptions: {
      output: {
        // Big, rarely-changing libraries get their own long-cached chunks so
        // app updates don't force shoppers to re-download them.
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-supabase": ["@supabase/supabase-js"],
        },
      },
    },
  },
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    react(),
    nyePage(),
    k3sPage(),
    blekoPage(),
    opinionsPage(),
    mode === "development" && componentTagger(),
    VitePWA({
      registerType: "autoUpdate",
      // The manifest's icons are cached through globPatterns below, minus the full-size one.
      includeManifestIcons: false,
      workbox: {
        navigateFallbackDenylist: [/^\/~oauth/],
        // Plus the Knots 3rd Space paper (5 KB; the product photos stay out).
        globPatterns: ["**/*.{js,css,html,ico,png,svg,gif,woff2}", "assets/paper-*.webp"],
        // The admin app's icons are only needed by the owner; don't make every shopper download them.
        // Nor the NYE page's link-preview image, which only chat apps fetch.
        // Nor the full-size app icon (fetched by the phone only when installing) or the email logo.
        // Of Overpass, only the main (Latin) file: accented letters, symbols, other alphabets and
        // italics load if a page needs them.
        globIgnores: [
          "**/admin-*.png", "og.png", "**/nye/og.png", "**/knots-3rd-space/og.png", "**/pwa-512.png", "**/logo-email.png",
          "**/overpass-*-italic-*.woff2", "**/overpass-latin-ext-*.woff2", "**/overpass-extra-*.woff2",
          "**/overpass-cyrillic-*.woff2", "**/overpass-vietnamese-*.woff2",
        ],
        skipWaiting: true,
        clientsClaim: true,
      },
      manifest: {
        name: "KNOTS",
        short_name: "KNOTS",
        description: "KNOTS Store",
        theme_color: "#0f0e0d",
        background_color: "#0f0e0d",
        display: "standalone",
        orientation: "portrait",
        start_url: BASE,
        // The KNOTS mark, cream on brown, same as favicon.ico (also apple-touch-icon,
        // admin-*.png, logo-email.png). Never the yellow character.
        icons: [
          {
            src: "/favicon.ico",
            sizes: "64x64",
            type: "image/x-icon",
          },
          {
            src: "/pwa-192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/pwa-512.png",
            sizes: "512x512",
            type: "image/png",
          },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
