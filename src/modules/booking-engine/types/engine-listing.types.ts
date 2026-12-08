/**
 * Whether a property shows in the Eazotel-wide hotel search (the engine's home page).
 * auto = the default rule: hidden when the account is one of Eazotel's own test accounts
 * (account holder's login on ADMIN_TEST_EMAIL_DOMAINS), shown otherwise.
 * The property's own link (?id=…&hid=…) always works, whatever is chosen here.
 */
export type ListingMode = "auto" | "show" | "hide";

/** A choice staff made for one property (only "show" and "hide" are stored). */
export interface ListingChoice {
  ndid: string;
  hid: string;
  mode: "show" | "hide";
  updatedAt: Date | null;
  updatedBy: string | null;
}

/** One property, as the admin console's "Hotel search" screen lists it. */
export interface ListingRow {
  ndid: string;
  hid: string;
  name: string;
  city: string;
  photo?: string;
  /** has rooms set up, so it can be found at all */
  bookable: boolean;
  /** the account holder logs in with an Eazotel / Fielmente address */
  testAccount: boolean;
  mode: ListingMode;
  /** what guests get today */
  listed: boolean;
  updatedAt: Date | null;
  updatedBy: string | null;
}
