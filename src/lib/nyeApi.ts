import { supabase } from "@/integrations/supabase/client";
import { type NyeTicket } from "@/lib/nye";

/**
 * Calls the nye-tickets function. supabase.functions.invoke() reports any
 * non-2xx as a generic error and leaves `data` null; the reason worth showing
 * is in the body.
 */
export async function tickets<T>(body: Record<string, unknown>): Promise<{ data: (T & { error?: string }) | null; error: string | null }> {
  try {
    const { data, error } = await supabase.functions.invoke("nye-tickets", { body });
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

// ---------- The free guest list ----------
//
// Only for people with the owner's secret link, knotsss.com/nye/?guest=<code>.
// Without a code the server checks, the page shows nothing about a guest list.

/** The link's query parameter. */
export const GUEST_PARAM = "guest";
/** The guest list form's id, so the button docked at the bottom on phones can send it. */
export const GUEST_FORM_ID = "nye-guest";
const GUEST_KEY = "knots-nye-guest";
const CODE = /^[A-Za-z0-9_-]{24,64}$/;

/** The guest list, as the server tells someone with the link. */
export type GuestStatus = "open" | "full" | "closed";

export function forgetGuestCode() {
  try {
    sessionStorage.removeItem(GUEST_KEY);
  } catch {
    // storage blocked: nothing was kept
  }
}

/**
 * The secret code, if this visit came from the guest list link. It's taken out
 * of the address bar straight away, so sharing the page (or a screenshot of
 * it) doesn't pass it on and nothing else the page loads sees it, and kept for
 * this tab only, so reloading still works.
 */
export function takeGuestCode(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  const fromLink = params.get(GUEST_PARAM);
  if (fromLink !== null) {
    params.delete(GUEST_PARAM);
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  }
  let kept: string | null = null;
  try {
    kept = sessionStorage.getItem(GUEST_KEY);
  } catch {
    // storage blocked: only the link itself counts
  }
  const code = (fromLink ?? kept ?? "").trim();
  if (!CODE.test(code)) {
    forgetGuestCode();
    return null;
  }
  try {
    sessionStorage.setItem(GUEST_KEY, code);
  } catch {
    // private browsing: fine until the page is reloaded
  }
  return code;
}

/** Whether the code opens the guest list: its status, null if it doesn't, "error" if the server couldn't be asked. */
export async function checkGuestList(code: string): Promise<GuestStatus | null | "error"> {
  const { data, error } = await tickets<{ guest: { status: GuestStatus } | null }>({ action: "guest", code });
  if (error || !data || !("guest" in data)) return "error";
  const status = data.guest?.status;
  return status === "open" || status === "full" || status === "closed" ? status : null;
}

export interface GuestFields {
  name: string;
  phone: string;
  instagram: string;
}

/** Joined (with their place), or why not. */
export type GuestJoin = { ticket: NyeTicket; already: boolean } | { message: string; reason?: "full" | "closed" | "invalid" };

/** Puts someone on the guest list; their place is kept on this device like a ticket. */
export async function joinGuestList(code: string, fields: GuestFields): Promise<GuestJoin> {
  const { data, error } = await tickets<{
    status: "confirmed" | "already";
    guest: { ref: string; name: string };
    reason?: "full" | "closed" | "invalid";
  }>({ action: "guest-join", code, ...fields });
  if (error || !data?.guest?.ref) {
    return { message: error ?? "Something went wrong — please try again.", reason: data?.reason };
  }
  return {
    already: data.status === "already",
    ticket: { ref: data.guest.ref, name: data.guest.name, email: null, quantity: 1, total: 0, currency: "aud", guest: true },
  };
}
