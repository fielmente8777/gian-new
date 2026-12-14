import type { TeamAccessAreaId, TeamMemberKind } from "../constants/team-access.js";

// ── team members ─────────────────────────────────────────────────────────────

/** One property a new or edited member may open, and what they may use there. */
export interface MemberLocationInput {
  hid: string;
  areas: TeamAccessAreaId[];
}

/** One person to add (a row of the bulk table, or the single "Add member" form). */
export interface NewMemberInput {
  name: string;
  email: string;
  /** "+<country code><digits>" (the DTO normalises it) */
  phone: string;
  password: string;
  locations: MemberLocationInput[];
}

export interface MemberChangesInput {
  name?: string;
  phone?: string;
  /** empty / left out = keep the current password */
  password?: string;
  locations?: MemberLocationInput[];
}

/** Who did something: a staff member in the admin console, a hotel user in the dashboard, or the server. */
export interface ActivityActor {
  kind: "staff" | "member" | "system";
  id: string | null;
  email: string | null;
  name: string | null;
}

/** A property of the client, as the team screens show it. */
export interface ClientProperty {
  hid: string;
  name: string | null;
}

export interface MemberLocationView {
  hid: string;
  /** the property's name, null when the property no longer exists */
  name: string | null;
  areas: TeamAccessAreaId[];
}

export interface TeamMemberView {
  id: string;
  name: string | null;
  email: string;
  phone: string | null;
  role: string | null;
  /** the account holder: the tenant's oldest admin */
  isOwner: boolean;
  /** admins see every property and every area; only team members are edited here */
  isAdmin: boolean;
  isActive: boolean;
  /** nexon's createdAt text */
  createdAt: string | null;
  locations: MemberLocationView[];
  /** full user or front-desk user, from the areas (TeamAccess.kindOf) */
  kind: TeamMemberKind;
  welcomeEmail: WelcomeEmailState | null;
}

/**
 * How many people the client's plan pays for (billing module), -1 = unlimited. Not enforced on
 * the trial, without a plan bought on the plans page, or once the plan has ended.
 */
export interface TeamSeatAllowance {
  enforced: boolean;
  planName: string | null;
  fullUsers: number;
  frontDeskUsers: number;
  /** rupees per month for one more */
  extraUserPrice: number;
  frontDeskUserPrice: number;
}

export type SeatAllowanceLookup = (ndid: string) => Promise<TeamSeatAllowance>;

/** What the plan pays for next to who is on the team. allowed -1 = unlimited. */
export interface TeamSeats {
  enforced: boolean;
  planName: string | null;
  full: { allowed: number; used: number };
  frontDesk: { allowed: number; used: number };
  extraUserPrice: number;
  frontDeskUserPrice: number;
}

/** A problem with one row: row is the 0-based index in what was sent. */
export interface RowProblem {
  row: number;
  field: "name" | "email" | "phone" | "password" | "locations";
  message: string;
}

export interface AddMembersResult {
  /** true when nothing was saved because some rows have problems (see `problems`) */
  rejected: boolean;
  problems: RowProblem[];
  created: { row: number; id: string; email: string; welcomeEmail: WelcomeRequestOutcome | "off" }[];
  /** rows that passed the check but failed to save (e.g. the email was taken meanwhile) */
  failed: { row: number; email: string; message: string }[];
}

// ── welcome emails ───────────────────────────────────────────────────────────

export type WelcomeEmailStatus = "queued" | "sending" | "sent" | "failed";

/** The "your Eazotel dashboard account is ready" email of one member (collection team_welcome_emails). */
export interface WelcomeEmailState {
  status: WelcomeEmailStatus;
  /** when it was last asked for */
  requestedAt: Date;
  requestedBy: string | null;
  sentAt: Date | null;
  error: string | null;
  /** how many times it has been sent */
  sends: number;
}

/**
 * queued = it will go out in a moment; already_queued = it is already waiting;
 * already_sent = it went out before (ask with resend); cooldown = sent a minute ago, wait;
 * busy = too many emails waiting on this server, try again shortly.
 */
export type WelcomeRequestOutcome = "queued" | "already_queued" | "already_sent" | "cooldown" | "busy";

export interface WelcomeEmailJob {
  userId: string;
  ndid: string;
  email: string;
  name: string | null;
  hotelName: string | null;
  /** "<property>: Leads, WhatsApp" lines for the email */
  access: string[];
  /** the sign-in address; stored with the job so gian can send it without its own setting */
  link?: string;
  /** set by the store when the job is claimed */
  token: string;
}

export interface WelcomeEmailStore {
  /**
   * Atomically takes the right to send: a member with no email yet, a failed one, one stuck in
   * queued/sending longer than staleMs (a restart), or (resend) one sent longer than cooldownMs
   * ago. Returns the claim token, or why it was not taken.
   */
  claim(
    job: Omit<WelcomeEmailJob, "token">,
    by: string | null,
    options: { resend: boolean; now: Date; staleMs: number; cooldownMs: number },
  ): Promise<{ token: string } | { refused: Exclude<WelcomeRequestOutcome, "queued" | "busy"> }>;
  /** queued → sending, only for this token. False when someone else took it. */
  start(userId: string, token: string, now: Date): Promise<boolean>;
  finish(userId: string, token: string, result: { ok: true } | { ok: false; error: string }, now: Date): Promise<void>;
  states(userIds: string[]): Promise<Map<string, WelcomeEmailState>>;
  forget(userId: string): Promise<void>;
}

// ── activity log ─────────────────────────────────────────────────────────────

/**
 * Where a line came from: admin = the Eazotel console, dashboard = reported by the hotel
 * dashboard after an action worked, server = something gian-new did itself.
 */
export type ActivitySource = "admin" | "dashboard" | "server";

export interface ActivityEntry {
  id: string;
  ndid: string;
  hid: string | null;
  at: Date;
  actor: ActivityActor;
  source: ActivitySource;
  /** a dotted name, e.g. team.member_added, member.signed_in, dashboard.action */
  action: string;
  /** short human text, e.g. "Added Riya Sharma (riya@hotel.com)" */
  summary: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
}

export type NewActivityEntry = Omit<ActivityEntry, "id" | "at"> & { at?: Date };

export interface ActivityQuery {
  ndid: string;
  limit: number;
  /** id of the last line already shown: returns older ones */
  before?: string;
  /** only lines older than this time (the console merges this log with the audit log by time) */
  beforeAt?: Date;
  /** only lines by this kind of actor */
  actorKind?: ActivityActor["kind"];
  /** only lines by this person (their Zucks_users id) */
  actorId?: string;
}

export interface ActivityStore {
  create(entries: NewActivityEntry[], now: Date): Promise<void>;
  list(query: ActivityQuery): Promise<{ items: ActivityEntry[]; nextCursor: string | null }>;
}

/** What other modules (admin) may do with a client's team. */
export interface TeamPort {
  members(ndid: string, properties: ClientProperty[]): Promise<TeamMemberView[]>;
  add(
    ndid: string,
    hotelName: string | null,
    properties: ClientProperty[],
    rows: NewMemberInput[],
    options: { sendWelcome: boolean; checkOnly: boolean },
    by: ActivityActor,
    ip?: string,
  ): Promise<AddMembersResult>;
  update(
    ndid: string,
    properties: ClientProperty[],
    userId: string,
    changes: MemberChangesInput,
    by: ActivityActor,
    ip?: string,
  ): Promise<{ before: TeamMemberView; after: TeamMemberView }>;
  remove(ndid: string, properties: ClientProperty[], userId: string, by: ActivityActor, ip?: string): Promise<TeamMemberView>;
  /** users the plan pays for and users on the team (the console shows it; only the dashboard is held to it) */
  seats(ndid: string): Promise<TeamSeats>;
  sendWelcome(
    ndid: string,
    hotelName: string | null,
    properties: ClientProperty[],
    userId: string,
    by: ActivityActor,
    resend: boolean,
  ): Promise<WelcomeRequestOutcome>;
  activity: {
    record(entries: NewActivityEntry[]): Promise<void>;
    list(query: ActivityQuery): Promise<{ items: ActivityEntry[]; nextCursor: string | null }>;
  };
}
