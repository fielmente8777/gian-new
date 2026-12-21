/**
 * Who counts as platform staff (Eazotel and Fielmente team).
 *
 * The email domain alone proves nothing: anyone can sign up with password and type
 * "someone@eazotel.com", and nexon even lets a hotel give its team members role "owner".
 * So staff = a sign-in that proved the person can read a mailbox on a staff domain. On those
 * domains every sign-in (password, Google, code only) ends with our emailed code
 * (AuthController; owner's decision, 2026-12-21), except the few logins listed in
 * AUTH_STAFF_NO_CODE_EMAILS, which are staff with a password or Google alone.
 */
export class StaffPolicy {
  private readonly domains: ReadonlySet<string>;
  private readonly noCode: ReadonlySet<string>;

  constructor(domains: readonly string[], noCodeEmails: readonly string[] = []) {
    this.domains = new Set(domains.map((domain) => domain.toLowerCase()));
    this.noCode = new Set(noCodeEmails.map((email) => email.toLowerCase()));
  }

  /** Password or Google must be followed by the emailed code. */
  needsCode(email: string): boolean {
    return this.isStaffEmail(email) && !this.isNoCodeStaff(email);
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
