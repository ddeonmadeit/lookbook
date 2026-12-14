import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { CartDrawer } from "./CartDrawer";
// The rotating KNOTS mark (the countdown's), in dark brown for the store's light background.
import logoSrc from "@/assets/logo-brown.gif";
import { useUIStore } from "@/stores/uiStore";
import { SiteMenuButton, SiteMenuPanel } from "./SiteMenu";

interface NavbarProps {
  sticky?: boolean;
  glassEffect?: boolean;
}

export const Navbar = ({ sticky = true, glassEffect = true }: NavbarProps) => {
  const { menuOpen, cartOpen } = useUIStore();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (!sticky || !glassEffect) return;
    const onScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, [sticky, glassEffect]);

  const showGlass = sticky && glassEffect && scrolled;

  return (
    <>
      {/* Menu button, top left (the menu's own × takes its place while it's open) */}
      <SiteMenuButton hidden={cartOpen} />

      <nav
        className={`${sticky ? "fixed" : "relative"} top-0 left-0 right-0 z-50 ${sticky ? "pt-[env(safe-area-inset-top)]" : ""} transition-all duration-300 ${
          showGlass ? "bg-background/85 backdrop-blur-md border-b border-border/20" : ""
        }`}
      >
        <div className="w-full px-5 py-3 flex items-center justify-between">
          {/* Spacer for toggle button */}
          <div className="w-8 h-8" />

          {/* Center: Logo - hidden when menu is open */}
          <div className={`absolute left-1/2 -translate-x-1/2 transition-opacity duration-300 ${menuOpen ? "opacity-0 pointer-events-none" : "opacity-100"}`}>
            <Link to="/">
              <img
                src={logoSrc}
                alt="Knots"
                className={`w-auto transition-all duration-500 ease-out ${
                  showGlass ? "h-16" : "h-8"
                }`}
              />
            </Link>
          </div>

          {/* Right: Cart bag icon */}
          <CartDrawer />
        </div>
      </nav>

      {/* The site's menu (the same on every page): src/components/SiteMenu.tsx */}
      <SiteMenuPanel />
    </>
  );
};
