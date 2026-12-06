/**
 * View-only logins have no Eazotel mailbox. The person signs in with a Login ID and a password
 * made for them. A Login ID is one of:
 *
 * - a short ID `<who>.<hotel>`: lower case letters, digits and hyphens, two parts joined by one
 *   dot, e.g. `spectra.northwellness`;
 * - an email address, e.g. `ashoo.bhatnaggar@spectrahospitality.com` (2026-12-02, Spectra asked
 *   for its people's own emails). It is only a name to sign in with: Eazotel never sends to it,
 *   and it can't reset the password or sign in with Google.
 *
 * 5 to 100 characters, stored in lower case.
 *
 * Inside Zucks_users (so gian and nexon can find the account) the row's email is
 * `<login id>@view.invalid`, with the "@" of an email Login ID written as "_at_"
 * (`ashoo.bhatnaggar_at_spectrahospitality.com@view.invalid`). ".invalid" is a name reserved by
 * RFC 2606 that can never receive email: nobody can reset the password through "Forgot
 * password", and nobody can sign in with Google as this address. People never see this form.
 * "_at_" can't make two Login IDs share a row: short IDs have no "_", and email domains have no
 * "_" either, so the last "_at_" is always where the "@" was.
 */
export const VIEWER_EMAIL_DOMAIN = "view.invalid";
export const EMAIL_AT_MARK = "_at_";

export const LOGIN_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
/** name@company.com (lower case): letters, digits and . _ % + ' - before the "@"; a real domain after it. */
export const LOGIN_EMAIL_PATTERN =
  /^[a-z0-9_%+'-]+(?:\.[a-z0-9_%+'-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
export const LOGIN_ID_MIN = 5;
export const LOGIN_ID_MAX = 100;

/** Password length and alphabet: no 0/O, 1/l/I, so it can be read out over the phone. */
export const PASSWORD_LENGTH = 14;
export const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** The most view-only logins one client may have. */
export const MAX_VIEWERS_PER_CLIENT = 10;

/** The most logins made in one "Add several" (never more than a client may have). */
export const MAX_VIEWERS_PER_ADD = MAX_VIEWERS_PER_CLIENT;

/** Token `typ` and audience: no other gian-new route accepts these tokens. */
export const VIEWER_TOKEN_TYPE = "viewer";
export const VIEWER_TOKEN_AUDIENCE = "eazotel-viewer";
