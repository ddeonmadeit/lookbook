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
  it("has NYE after the store, going to the NYE page", () => {
    const links = menuAt("/");
    expect(links.map((a) => a.textContent)).toEqual(["Store", "NYE", "3rd Space", "About", "Contact"]);
    expect(links[1]).toHaveAttribute("href", "/nye");
  });

  it("shows NYE as the page you're on, on the NYE page", () => {
    expect(current(menuAt("/nye"))).toEqual(["NYE"]);
  });

  it("still knows the NYE page with a slash on the end (how links to it often arrive)", () => {
    expect(current(menuAt("/nye/"))).toEqual(["NYE"]);
  });

  it("shows the store as the page you're on, on the store", () => {
    expect(current(menuAt("/"))).toEqual(["Store"]);
  });
});
