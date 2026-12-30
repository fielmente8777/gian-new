/**
 * What a view-only login may do through the gateway, per backend. Everything is matched on the
 * cleaned path (see ViewerAccessPolicy.clean): lower case, "." / ".." resolved, repeated and
 * trailing slashes removed, so "/API/V1//call/import/" is the same as "/api/v1/call/import".
 *
 *   GET / HEAD      allowed, unless the path is in DENIED (some GETs change data)
 *   POST            only paths in READ_POSTS (reads that happen to use POST, and the export code)
 *   anything else   never
 *
 * Found by reading the dashboard's API files (every query sent as POST) and the GET routes of
 * gian and nexon whose names say they change something. Add a path here when a page a viewer
 * should see answers "View only" by mistake.
 */

/** The backends the dashboard calls that a view-only login reads through the gateway. */
export const VIEWER_SERVICES = ["core", "node", "app"] as const;
export type ViewerService = (typeof VIEWER_SERVICES)[number];

/** Reads sent as POST. */
export const READ_POSTS: Readonly<Record<ViewerService, readonly RegExp[]>> = {
  // nexon
  core: [
    /^\/inventory\/getinventory\/all\/nextprev\/[^/]+\/[^/]+$/, // booking engine: inventory calendar
    /^\/price\/getprice\/all\/nextprev\/[^/]+$/, // booking engine: price calendar
    /^\/razorpay\/v1\/payments$/, // payments list
    /^\/razorpay\/v1\/filtered\/(orders|payments)$/, // find one payment / order
  ],
  // gian
  node: [
    /^\/api\/v1\/meta-report\/live$/, // Meta report: live numbers
    /^\/api\/v1\/reports\/parts$/, // dashboard report: which parts have data
    /^\/api\/v1\/whatsapp\/campaign\/trade-preview$/, // how many partners a campaign would reach (count only)
    // exporting leads: the code goes to the owner's WhatsApp / email, as for any team member
    /^\/api\/v1\/otp\/send-otp$/,
    /^\/api\/v1\/otp\/verify-otp$/,
  ],
  // gian-new itself: nothing read by POST
  app: [],
};

/** Never, whatever the method: these change data even on GET, or are account settings. */
export const DENIED: Readonly<Record<ViewerService, readonly RegExp[]>> = {
  core: [
    /^\/eazotel\/update-all-query$/, // rewrites every enquiry
    /^\/google\/(auth|callback)(\/|$)/, // Google sign-in / connection
    /^\/twilio(\/|$)/,
    /^\/admin(\/|$)/, // nexon's staff login and account switching
    /^\/user\/(create|edit|delete|googleauth)(\/|$)/, // team and sign-in
    /^\/eazotel\/(ceateuser|edit\/password)(\/|$)/,
  ],
  node: [
    /^\/api\/v1\/call\/import$/, // pulls calls from Exotel into the database
    /^\/api\/v1\/call\/leads\/backfill$/,
    /^\/api\/v1\/auth(\/|$)/, // passwords, Meta / Google sign-in
    /^\/api\/v1\/admin(\/|$)/,
    /^\/api\/v1\/fcm(\/|$)/, // phone push registration
    /^\/api\/v1\/(notification|notifications|in-app-notification|in-app-notifications)(\/|$)/, // a viewer gets no notifications
    /\/(connect|callback|start)$/, // every OAuth connection (Google, Gmail, Drive, GBP, Meta)
    /\/oauth\//,
    /\/sync$/, // Google Ads / Analytics sync
    /^\/api\/v1\/email-marketing\/sender-mailbox\/detect$/,
  ],
  // gian-new: only the Google and ChatGPT Ads reads and the booking pages moved from nexon (rooms, prices and
  // inventory, packages, bookings, payments, front desk); its other routes take the view-only token's own checks
  app: [
    /^(?!\/api\/v1\/(google(-ads)?|chatgpt-ads|booking-desk|rooms|front-desk)(\/|$))/, // anything else
    /^\/api\/v1\/google-ads\/(oauth|connect|connections|sync|manage\/locations)(\/|$)/, // sign-ins, account picking, syncs
    /^\/api\/v1\/chatgpt-ads\/(connect|sync)(\/|$)/, // saving a key, syncs
    /^\/api\/v1\/google\/(oauth|analytics\/(connect|properties))(\/|$)/, // Google sign-in, picking a property
  ],
};
