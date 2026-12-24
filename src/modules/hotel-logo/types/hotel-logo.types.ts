export interface LogoWriteResult {
  /** WebsiteData copies changed (0 or 1) */
  website: number;
  /** BookingEngineData copies changed (0 to 2) */
  engine: number;
}

export interface HotelLogoStore {
  current(ndid: string, hid: string): Promise<string | null | undefined>;
  replacePlaceholder(ndid: string, hid: string, url: string): Promise<LogoWriteResult>;
}

export type LogoFillOutcome =
  /** saved as the property's logo */
  | "saved"
  /** found, not written (dry run) */
  | "found"
  /** the property already has its own logo: left alone */
  | "has_logo"
  /** no website entry for this property */
  | "no_property"
  /** the website has no usable logo (or couldn't be read) */
  | "not_found"
  /** too many look-ups at once: skipped */
  | "busy";

export interface LogoFillResult {
  outcome: LogoFillOutcome;
  /** the saved (or, in a dry run, the found) logo */
  url?: string;
  /** where it was found on the hotel's site */
  sourceUrl?: string;
  width?: number;
  height?: number;
}

/** What other modules (accounts) may call. */
export interface HotelLogoPort {
  /**
   * Looks for the logo on the hotel's website and saves it in the background, only over a
   * placeholder. Never throws and never slows the caller.
   */
  fillInBackground(ndid: string, hid: string, website: string): void;
}
