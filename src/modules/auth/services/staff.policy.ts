/**
 * Who counts as platform staff (Eazotel and Fielmente team).
 *
 * The email domain alone proves nothing: anyone can sign up with password and type
 * "someone@eazotel.com", and nexon even lets a hotel give its team members role "owner".
 * Owner's decision 2026-12-22: staff emails sign in like everyone else (password, Google or the
 * code, no extra code step) and every one of those sign-ins is staff, so an urgent login works
 * even when the code email is late. What still guards the client list: the dashboard only lists
 * clients for an active admin console user with "Open client accounts".
 *
 * AUTH_STAFF_CODE_METHODS (password, google) brings back the 2026-12-21 rule: those sign-ins end
 * with the emailed code, and a password alone is staff only for AUTH_STAFF_NO_CODE_EMAILS.
 */
export type StaffCodeMethod = "password" | "google";

export class StaffPolicy {
  private readonly domains: ReadonlySet<string>;
  private readonly noCode: ReadonlySet<string>;
  private readonly codeMethods: ReadonlySet<StaffCodeMethod>;

  constructor(
    domains: readonly string[],
    noCodeEmails: readonly string[] = [],
    codeMethods: readonly StaffCodeMethod[] = [],
  ) {
    this.domains = new Set(domains.map((domain) => domain.toLowerCase()));
    this.noCode = new Set(noCodeEmails.map((email) => email.toLowerCase()));
    this.codeMethods = new Set(codeMethods);
  }

  /** This way of signing in must be followed by the emailed code (only per AUTH_STAFF_CODE_METHODS). */
  needsCode(email: string, method: StaffCodeMethod): boolean {
    return this.codeMethods.has(method) && this.isStaffEmail(email) && !this.isNoCodeStaff(email);
  }

  /** A right password alone makes this sign-in staff (no code step for staff passwords). */
  passwordIsStaff(email: string): boolean {
    if (!this.isStaffEmail(email)) return false;
    return !this.codeMethods.has("password") || this.isNoCodeStaff(email);
  }

  /** Staff with a password alone (AUTH_STAFF_NO_CODE_EMAILS). */
  isNoCodeStaff(email: string): boolean {
    return this.isStaffEmail(email) && this.noCode.has(email.trim().toLowerCase());
  }

  isStaffEmail(email: string): boolean {
    const domain = email.trim().toLowerCase().split("@")[1];
    return domain !== undefined && this.domains.has(domain);
  }

  /** For a fresh Google login: verified email on a staff domain. */
  isStaffGoogleLogin(identity: { email: string; emailVerified: boolean }): boolean {
    return identity.emailVerified && this.isStaffEmail(identity.email);
  }
}
