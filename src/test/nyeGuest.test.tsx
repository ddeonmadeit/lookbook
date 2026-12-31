import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));

import NyeGuestPanel from "@/components/NyeGuestPanel";
import { GUEST_FORM_ID, checkGuestList, joinGuestList, takeGuestCode, takeLinkCode } from "@/lib/nyeApi";

const CODE = "FictionalTestCodeFictional123456";

/** What supabase.functions.invoke gives back for a non-2xx answer. */
const httpError = (status: number, body: unknown) => ({
  data: null,
  error: Object.assign(new Error("Edge Function returned a non-2xx status code"), {
    context: new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
  }),
});

beforeEach(() => {
  invoke.mockReset();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/nye/");
});
afterEach(cleanup);

describe("the guest list link", () => {
  it("takes the code out of the address bar, keeping anything else, and remembers it for the tab", () => {
    window.history.replaceState({ idx: 0 }, "", `/nye/?utm_source=ig&guest=${CODE}#tickets`);
    expect(takeGuestCode()).toBe(CODE);
    expect(window.location.search).toBe("?utm_source=ig");
    expect(window.location.hash).toBe("#tickets");
    expect(window.history.state).toEqual({ idx: 0 });
    // A reload of the same tab still has it.
    expect(takeGuestCode()).toBe(CODE);
  });

  it("ignores anything that isn't a code, and forgets a kept one", () => {
    sessionStorage.setItem("knots-nye-guest", CODE);
    window.history.replaceState(null, "", "/nye/?guest=%3Cscript%3E");
    expect(takeGuestCode()).toBeNull();
    expect(window.location.search).toBe("");
    expect(sessionStorage.getItem("knots-nye-guest")).toBeNull();
    window.history.replaceState(null, "", "/nye/?guest=short");
    expect(takeGuestCode()).toBeNull();
  });

  it("no link, nothing kept: no code", () => {
    expect(takeGuestCode()).toBeNull();
  });
});

describe("the $40 link", () => {
  it("takes its code out of the address bar and remembers it for the tab, apart from the guest list's", () => {
    window.history.replaceState(null, "", `/nye/?access=${CODE}&utm_source=ig`);
    expect(takeLinkCode()).toBe(CODE);
    expect(window.location.search).toBe("?utm_source=ig");
    expect(takeLinkCode()).toBe(CODE);
    expect(takeGuestCode()).toBeNull();
  });

  it("ignores anything that isn't a code, and a guest list link isn't one", () => {
    window.history.replaceState(null, "", "/nye/?access=%3Cscript%3E");
    expect(takeLinkCode()).toBeNull();
    expect(window.location.search).toBe("");
    window.history.replaceState(null, "", `/nye/?guest=${CODE}`);
    expect(takeLinkCode()).toBeNull();
    expect(window.location.search).toBe(`?guest=${CODE}`);
  });
});

describe("asking the server", () => {
  it("a good code gets its status; a wrong one gets nothing; trouble is told apart", async () => {
    invoke.mockResolvedValueOnce({ data: { guest: { status: "open" } }, error: null });
    expect(await checkGuestList(CODE)).toBe("open");
    expect(invoke).toHaveBeenLastCalledWith("nye-tickets", { body: { action: "guest", code: CODE } });
    invoke.mockResolvedValueOnce({ data: { guest: { status: "full" } }, error: null });
    expect(await checkGuestList(CODE)).toBe("full");
    invoke.mockResolvedValueOnce({ data: { guest: null }, error: null });
    expect(await checkGuestList(CODE)).toBeNull();
    invoke.mockResolvedValueOnce(httpError(500, { error: "Something went wrong" }));
    expect(await checkGuestList(CODE)).toBe("error");
    invoke.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await checkGuestList(CODE)).toBe("error");
  });

  it("joining gives a place kept like a ticket, marked as the guest list", async () => {
    invoke.mockResolvedValueOnce({ data: { status: "confirmed", guest: { ref: "KN-1A2B3C4D", name: "Alex Example" } }, error: null });
    const fields = { name: "Alex Example", phone: "0491 570 156", instagram: "" };
    const joined = await joinGuestList(CODE, fields);
    expect(invoke).toHaveBeenLastCalledWith("nye-tickets", { body: { action: "guest-join", code: CODE, ...fields } });
    expect(joined).toEqual({
      already: false,
      ticket: { ref: "KN-1A2B3C4D", name: "Alex Example", email: null, quantity: 1, total: 0, currency: "aud", guest: true },
    });
    invoke.mockResolvedValueOnce({ data: { status: "already", guest: { ref: "KN-1A2B3C4D", name: "Alex Example" } }, error: null });
    expect(await joinGuestList(CODE, fields)).toMatchObject({ already: true });
  });

  it("says why not: full, a replaced link, a bad number", async () => {
    invoke.mockResolvedValueOnce(httpError(409, { error: "Sorry, the guest list is full.", reason: "full" }));
    expect(await joinGuestList(CODE, { name: "A", phone: "0491570156", instagram: "" })).toEqual({
      message: "Sorry, the guest list is full.",
      reason: "full",
    });
    invoke.mockResolvedValueOnce(httpError(404, { error: "This link doesn't work any more.", reason: "invalid" }));
    expect(await joinGuestList(CODE, { name: "A", phone: "0491570156", instagram: "" })).toMatchObject({ reason: "invalid" });
    invoke.mockResolvedValueOnce(httpError(400, { error: "Enter a valid phone number." }));
    expect(await joinGuestList(CODE, { name: "A", phone: "12", instagram: "" })).toEqual({
      message: "Enter a valid phone number.",
      reason: undefined,
    });
  });
});

describe("the guest list panel", () => {
  const props = { joined: null, message: null, onJoin: vi.fn(), onAgain: vi.fn(), cta: <button type="submit">Join the list</button> };

  it("open: a name, a mobile and an optional Instagram, sent together", () => {
    const onJoin = vi.fn();
    const { container } = render(<NyeGuestPanel {...props} status="open" onJoin={onJoin} />);
    expect(screen.getByText("You're invited")).toBeTruthy();
    expect(container.querySelector(`form#${GUEST_FORM_ID}`)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alex Example" } });
    fireEvent.change(screen.getByLabelText("Mobile"), { target: { value: "0491 570 156" } });
    fireEvent.change(screen.getByLabelText(/Instagram/), { target: { value: "@alex" } });
    fireEvent.submit(container.querySelector("form")!);
    expect(onJoin).toHaveBeenCalledWith({ name: "Alex Example", phone: "0491 570 156", instagram: "@alex" });
  });

  it("joined: no form, and a way to put someone else down", () => {
    const onAgain = vi.fn();
    const ticket = { ref: "KN-1A2B3C4D", name: "Alex", email: null, quantity: 1, total: 0, currency: "aud", guest: true };
    const { container } = render(<NyeGuestPanel {...props} status="open" joined={{ ticket, already: false }} onAgain={onAgain} />);
    expect(screen.getByText("You're on the list")).toBeTruthy();
    expect(container.querySelector("form")).toBeNull();
    fireEvent.click(screen.getByText("Add someone else"));
    expect(onAgain).toHaveBeenCalled();
  });

  it("full: like a sold-out release, without the form", () => {
    const { container } = render(<NyeGuestPanel {...props} status="full" />);
    expect(screen.getByText("Full")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Sorry, the guest list is full.");
    expect(container.querySelector(".nye-tier.is-sold-out")).toBeTruthy();
    expect(container.querySelector("form")).toBeNull();
  });

  it("a replaced link: closed, with the reason", () => {
    render(<NyeGuestPanel {...props} status="closed" message="This link doesn't work any more." />);
    expect(screen.getByText("Closed")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("This link doesn't work any more.");
  });
});
