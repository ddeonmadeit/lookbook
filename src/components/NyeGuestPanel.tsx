import { useEffect, useRef, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { type NyeTicket } from "@/lib/nye";
import { type GuestFields, type GuestStatus, GUEST_FORM_ID } from "@/lib/nyeApi";

interface Props {
  status: GuestStatus;
  /** Who was just put on the list on this visit, if anyone. */
  joined: { ticket: NyeTicket; already: boolean } | null;
  message: string | null;
  onJoin: (fields: GuestFields) => void;
  /** Back to the form, to put someone else's name down. */
  onAgain: () => void;
  /** The join button. On phones it sits in the dock at the bottom of the screen instead. */
  cta: ReactNode;
  style?: CSSProperties;
}

/**
 * The free guest list, in place of the tickets, for someone who came from the
 * owner's secret link. Styled by the NYE page.
 */
const NyeGuestPanel = ({ status, joined, message, onJoin, onAgain, cta, style }: Props) => {
  const open = status === "open";
  const nameRef = useRef<HTMLInputElement>(null);
  const focusName = useRef(false);

  // After "Add someone else", straight to the name field.
  useEffect(() => {
    if (!joined && focusName.current) {
      focusName.current = false;
      nameRef.current?.focus();
    }
  }, [joined]);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const field = (key: keyof GuestFields) => String(form.get(key) ?? "");
    onJoin({ name: field("name"), phone: field("phone"), instagram: field("instagram") });
  };

  // Full: shown like a sold-out release.
  const title = !open ? "Guest entry" : joined ? (joined.already ? "You're already on it" : "You're on the list") : "You're invited";
  const line = status === "full" ? "Full" : status === "closed" ? "Closed" : joined ? "Free entry — give your name at the door" : "Free entry — put your name down";
  const note = message ?? (status === "full" ? "Sorry, the guest list is full." : null);

  return (
    <div className="nye-panel nye-guest nye-rise" style={style}>
      <p className="nye-panel-name">Guest list</p>
      <ul className="nye-tiers">
        <li className={`nye-tier${!open ? " is-sold-out" : joined ? "" : " is-on-sale"}`}>
          {open && !joined && (
            <>
              <span className="nye-tier-flow" aria-hidden />
              <span className="nye-tier-fill" aria-hidden />
            </>
          )}
          <div>
            <p className="nye-tier-name">{title}</p>
            <p className="nye-tier-line">{line}</p>
          </div>
          <p className="nye-tier-price">Free</p>
        </li>
      </ul>

      {open && !joined && (
        <form id={GUEST_FORM_ID} className="nye-guest-form" onSubmit={submit}>
          <label className="nye-field">
            <span>Name</span>
            <input ref={nameRef} name="name" autoComplete="name" required maxLength={80} />
          </label>
          <label className="nye-field">
            <span>Mobile</span>
            <input name="phone" type="tel" inputMode="tel" autoComplete="tel" required maxLength={24} />
          </label>
          <label className="nye-field">
            <span>
              Instagram <em>· optional</em>
            </span>
            <input name="instagram" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="@" maxLength={60} />
          </label>
          <div className="nye-panel-buy">{cta}</div>
        </form>
      )}

      {open && joined && (
        <button
          type="button"
          className="nye-again"
          onClick={() => {
            focusName.current = true;
            onAgain();
          }}
        >
          Add someone else
        </button>
      )}

      {note && (
        <p className="nye-message" role="alert">
          {note}
        </p>
      )}
    </div>
  );
};

export default NyeGuestPanel;
