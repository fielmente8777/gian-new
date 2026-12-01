/**
 * View-only logins have no mailbox. The person signs in with a short Login ID such as
 * `spectra.northwellness` and a password made for them.
 *
 * Login ID: `<who>.<hotel>`, lower case letters, digits and hyphens, 5 to 40 characters, e.g.
 * `spectra.northwellness`. It has no "@", which is how the dashboard's sign-in page knows to send
 * it here instead of to the normal email sign-in.
 *
 * Inside Zucks_users (so gian and nexon can find the account) the row's email is
 * `<login id>@view.invalid`. ".invalid" is a name reserved by RFC 2606 that can never receive
 * email: nobody can reset the password through "Forgot password", and nobody can sign in with
 * Google as this address. People never see this form.
 */
export const VIEWER_EMAIL_DOMAIN = "view.invalid";

export const LOGIN_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
export const LOGIN_ID_MIN = 5;
export const LOGIN_ID_MAX = 40;

/** Password length and alphabet: no 0/O, 1/l/I, so it can be read out over the phone. */
export const PASSWORD_LENGTH = 14;
export const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** The most view-only logins one client may have. */
export const MAX_VIEWERS_PER_CLIENT = 10;

/** Token `typ` and audience: no other gian-new route accepts these tokens. */
export const VIEWER_TOKEN_TYPE = "viewer";
export const VIEWER_TOKEN_AUDIENCE = "eazotel-viewer";
