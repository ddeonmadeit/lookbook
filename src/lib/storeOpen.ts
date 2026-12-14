import { createContext } from "react";

/**
 * Whether this visitor can get into the store yet: it's live, or they're logged in to the
 * dashboard. Set by the app's gate (App.tsx). While it's false, the site's menu leaves out the
 * pages that would only show the countdown.
 */
export const StoreOpenContext = createContext(true);
