import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SiteMenuPanel } from "@/components/SiteMenu";

/** The site menu's links, as it shows on the page at `path`. */
function menuAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SiteMenuPanel />
    </MemoryRouter>,
  );
  return within(screen.getByRole("navigation", { name: "Site" })).getAllByRole("link");
}

const current = (links: HTMLElement[]) => links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent);

describe("the site menu", () => {
  it("has the store, 3rd Space, About and Contact (NYE came off after the night)", () => {
    const links = menuAt("/");
    expect(links.map((a) => a.textContent)).toEqual(["Store", "3rd Space", "About", "Contact"]);
    expect(links.some((a) => a.getAttribute("href") === "/nye")).toBe(false);
  });

  it("on the NYE page, which is still up for tickets, no item shows as the page you're on", () => {
    expect(current(menuAt("/nye"))).toEqual([]);
  });

  it("the same with a slash on the end (how links to it often arrive)", () => {
    expect(current(menuAt("/nye/"))).toEqual([]);
  });

  it("shows the store as the page you're on, on the store", () => {
    expect(current(menuAt("/"))).toEqual(["Store"]);
  });
});
