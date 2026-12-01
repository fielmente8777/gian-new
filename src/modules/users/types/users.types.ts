/** Access of a team member to one property (Zucks_users.assigned_location[]). */
export interface LocationAccess {
  hid: string;
  /** Names of the access-scope flags that are true for this property. */
  scopes: string[];
}

/**
 * A dashboard user as the rest of gian-new sees it: clean types, no password hash,
 * no Mongo document. Built from Zucks_users by UserMapper.
 */
export interface UserRecord {
  id: string;
  /** Owner (tenant) id. Every user of one hotel group shares it. */
  ndid: string | null;
  email: string;
  displayName: string | null;
  userName: string | null;
  phone: string | null;
  role: string | null;
  isAdmin: boolean;
  isActive: boolean;
  googleId: string | null;
  /** Names of the account-level access-scope flags that are true. */
  scopes: string[];
  locations: LocationAccess[];
  onboarding: boolean;
  createdAt: string | null;
}

export interface CreateOwnerInput {
  email: string;
  name: string;
  phone?: string;
  googleId?: string;
  /** Value for nexon's `accesskey` field (SHA-256 hex, or an unusable marker). */
  legacyPasswordHash: string;
}

/** One property a team member may open, and every access flag stored for it (nexon writes all 22). */
export interface TeamLocationInput {
  hid: string;
  accessScope: Record<string, boolean>;
}

/** A hotel team member, written in the shape nexon's /user/create writes. */
export interface CreateTeamMemberInput {
  ndid: string;
  email: string;
  name: string;
  phone: string | null;
  /** nexon's `accesskey`: SHA-256 hex of the password */
  legacyPasswordHash: string;
  locations: TeamLocationInput[];
}

/** A view-only login's row in Zucks_users (see the viewers module). It can never sign in through nexon. */
export interface CreateViewerInput {
  ndid: string;
  /** the internal login email, e.g. spectra.northwellness@view.invalid */
  email: string;
  name: string;
  locations: TeamLocationInput[];
}

/** What can change on a team member. The email and the tenant never change. */
export interface TeamMemberUpdate {
  name?: string;
  phone?: string | null;
  locations?: TeamLocationInput[];
  legacyPasswordHash?: string;
}

/**
 * What other modules may do with users. Auth depends on this interface, not on the
 * users module's classes (README §3.4), so tests can pass an in-memory fake.
 */
export interface UsersPort {
  findById(id: string): Promise<UserRecord | null>;
  /** Exact match first (what nexon does), then case-insensitive. */
  findByEmail(email: string): Promise<UserRecord | null>;
  /** The account holder of a tenant: its oldest admin user (nexon creates the owner first). */
  findOwnerByNdid(ndid: string): Promise<UserRecord | null>;
  /** Tenants (ndid) whose account holder (oldest admin user) logs in with an email on one of these domains. */
  ownerNdidsWithEmailDomains(domains: string[]): Promise<string[]>;
  /** Tenants with any login email containing this text (case-insensitive), at most `limit`. */
  ndidsByEmail(text: string, limit: number): Promise<string[]>;
  /** Every user of one tenant, oldest first (the first admin is the account holder). */
  listByNdid(ndid: string): Promise<UserRecord[]>;
  /**
   * Saves a user's phone (null clears it). onlyIfEmpty: only when none is stored, checked in
   * the same write, so an existing number is never replaced. True when it changed.
   */
  setPhone(id: string, phone: string | null, options?: { onlyIfEmpty?: boolean }): Promise<boolean>;
  /** Account holders (oldest admin of each tenant) with no phone stored, at most `limit`. */
  ownersWithoutPhone(limit: number): Promise<UserRecord[]>;
  createOwner(input: CreateOwnerInput): Promise<UserRecord>;
  /** Of these emails, the ones any account already logs in with (any case), lower-cased. */
  emailsInUse(emails: string[]): Promise<string[]>;
  /** A team member (role admin, isAdmin false) of an existing tenant. The caller checks the email is free. */
  createTeamMember(input: CreateTeamMemberInput): Promise<UserRecord>;
  /** Only a team member of this tenant, never an admin or the account holder. Null when there is none. */
  updateTeamMember(id: string, ndid: string, changes: TeamMemberUpdate): Promise<UserRecord | null>;
  /** A view-only login of an existing tenant (role "viewer"). The caller checks the email is free. */
  createViewer(input: CreateViewerInput): Promise<UserRecord>;
  /** Deletes a team member of this tenant (never an admin). True when one was deleted. */
  removeTeamMember(id: string, ndid: string): Promise<boolean>;
  linkGoogleAccount(id: string, googleId: string): Promise<void>;
  /** nexon's password hash (`accesskey`). Only the auth module reads or writes it. */
  getLegacyPasswordHash(id: string): Promise<string | null>;
  setLegacyPasswordHash(id: string, hash: string): Promise<void>;
}
