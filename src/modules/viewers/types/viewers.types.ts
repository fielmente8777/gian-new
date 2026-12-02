import type { IssuedToken } from "../../auth/index.js";
import type { NewActivityEntry } from "../../team/index.js";
import type { ViewerAreaId } from "../constants/viewer-areas.js";

/**
 * What one view-only login may see. `null` = all, including properties / areas added later.
 * Areas are the team areas (Leads, WhatsApp, Calls …) without Team management.
 */
export interface ViewerAccess {
  hids: string[] | null;
  areas: ViewerAreaId[] | null;
}

/** Who created or changed a view-only login: Eazotel staff (console) or the hotel's owner / admin (dashboard). */
export interface ViewerActor {
  kind: "staff" | "member";
  id: string | null;
  email: string | null;
  name: string | null;
}

/** A view-only login as stored in `viewer_accounts`. */
export interface ViewerAccount {
  id: string;
  /** the client (tenant) it can see */
  ndid: string;
  /** its row in Zucks_users (what gian and nexon resolve the account from) */
  userId: string;
  /** what the person types to sign in, e.g. spectra.northwellness */
  loginId: string;
  /** the row's email in Zucks_users: <loginId>@view.invalid (never shown) */
  email: string;
  name: string;
  /** bcrypt; the password itself is shown once, when made */
  passwordHash: string;
  enabled: boolean;
  access: ViewerAccess;
  /** goes up on every password reset, access change or switch-off; older sign-ins stop at once */
  tokenVersion: number;
  createdAt: Date;
  createdBy: ViewerActor;
  lastLoginAt: Date | null;
  passwordChangedAt: Date;
}

/** What the screens show: never the hash. */
export interface ViewerView {
  id: string;
  /** its Zucks_users row: the actor id of its lines in the hotel activity log */
  userId: string;
  loginId: string;
  name: string;
  enabled: boolean;
  access: ViewerAccess;
  createdAt: Date;
  createdBy: ViewerActor;
  lastLoginAt: Date | null;
  passwordChangedAt: Date;
}

/**
 * A new login, or a new password: `password` is the one the server made, in this answer only.
 * Null when the person typed the password themselves (they already know it).
 */
export interface ViewerWithPassword {
  viewer: ViewerView;
  password: string | null;
}

/** The list screen: the logins, and what can be given (the client's properties and the areas). */
export interface ViewersPage {
  hotelName: string | null;
  properties: { hid: string; name: string | null }[];
  areas: { id: ViewerAreaId; label: string }[];
  viewers: ViewerView[];
}

export interface ViewerAccountStore {
  /** Throws LoginIdTakenError when the login ID already exists. */
  create(doc: Omit<ViewerAccount, "id">): Promise<ViewerAccount>;
  findById(id: string): Promise<ViewerAccount | null>;
  findByLoginId(loginId: string): Promise<ViewerAccount | null>;
  listByNdid(ndid: string): Promise<ViewerAccount[]>;
  /** Of these login IDs, the ones already used. */
  loginIdsTaken(loginIds: string[]): Promise<string[]>;
  /** Changes one login of this client; `bumpVersion` ends its current sign-ins. Null when there is none. */
  update(
    id: string,
    ndid: string,
    set: Partial<Pick<ViewerAccount, "enabled" | "passwordHash" | "passwordChangedAt" | "lastLoginAt" | "name" | "access">>,
    options?: { bumpVersion?: boolean },
  ): Promise<ViewerAccount | null>;
  remove(id: string, ndid: string): Promise<boolean>;
}

/** The client's name and properties (profiles module). */
export type HotelLookup = (ndid: string) => Promise<{ hotelName: string | null; properties: { hid: string; name: string | null }[] } | null>;

/** Signs and checks view-only sign-in tokens (auth module's TokenService). */
export interface ViewerTokenSigner {
  signScoped(typ: string, subject: string, claims: Record<string, unknown>, options: { audience: string; ttl: string }): Promise<IssuedToken>;
  verifyScoped(token: string, typ: string, audience: string): Promise<Record<string, unknown> & { sub: string }>;
}

/**
 * The token nexon and gian understand, for the gateway's own calls on the viewer's behalf
 * (auth module's ClientAccountTokens). It never leaves gian-new.
 */
export interface BackendTokens {
  issue(email: string): Promise<{ token: string; expiresAt: Date }>;
}

/** The hotel activity log (team module). */
export type ActivityRecorder = (entries: NewActivityEntry[]) => Promise<void>;

/** Who is signed in through a view-only token, checked on every gateway request. */
export interface ViewerSession {
  account: ViewerAccount;
}

/** What other modules (the admin console) may do with view-only logins. */
export interface NewViewerInput {
  /** left out when a Login ID is given: made from it ("Ashoo Bhatnaggar") */
  name?: string;
  /** an email (name@company.com) or <who>.<hotel>; left out = made from the name */
  loginId?: string;
  /** typed by the person making it (8+ characters); left out = the server makes one */
  password?: string;
  /** left out = everything */
  access?: ViewerAccess;
}

/** A row of "Add several" that can't be made (rows count from 0). */
export interface ViewerRowProblem {
  row: number;
  field: "name" | "loginId" | "password" | "access";
  message: string;
}

export interface AddViewersResult {
  /** true when nothing was made because some rows have problems (see `problems`) */
  rejected: boolean;
  problems: ViewerRowProblem[];
  created: (ViewerWithPassword & { row: number })[];
  /** rows that passed the check but failed to save (e.g. the Login ID was taken meanwhile) */
  failed: { row: number; loginId: string | null; code: string; message: string }[];
}

export interface ViewersPort {
  list(ndid: string): Promise<ViewerView[]>;
  /** the list plus what can be given (properties, areas) */
  page(ndid: string): Promise<ViewersPage>;
  suggestLoginId(ndid: string, name: string): Promise<string>;
  create(ndid: string, input: NewViewerInput, actor: ViewerActor, ip?: string): Promise<ViewerWithPassword>;
  /** "Add several": every row checked first (nothing made if any has a problem), then made one by one */
  createMany(
    ndid: string,
    rows: NewViewerInput[],
    options: { access?: ViewerAccess; checkOnly?: boolean },
    actor: ViewerActor,
    ip?: string,
  ): Promise<AddViewersResult>;
  /** `password` typed (8+ characters), or left out for one made by the server; open sessions end */
  resetPassword(ndid: string, id: string, actor: ViewerActor, ip?: string, password?: string): Promise<ViewerWithPassword>;
  /** what the login may see; open sessions end, so the menu matches at the next sign-in */
  setAccess(ndid: string, id: string, access: ViewerAccess, actor: ViewerActor, ip?: string): Promise<ViewerView>;
  setEnabled(ndid: string, id: string, enabled: boolean, actor: ViewerActor, ip?: string): Promise<ViewerView>;
  remove(ndid: string, id: string, actor: ViewerActor, ip?: string): Promise<ViewerView>;
}
