import { randomInt } from "node:crypto";

import type { ActivityActor } from "../../team/index.js";
import { ACCESS_SCOPE_KEYS, type TeamLocationInput, type UsersPort } from "../../users/index.js";
import { AREA_EXTRA_FLAGS, VIEWER_AREA_IDS, VIEWER_AREAS, type ViewerAreaId } from "../constants/viewer-areas.js";
import {
  EMAIL_AT_MARK,
  LOGIN_EMAIL_PATTERN,
  LOGIN_ID_MAX,
  LOGIN_ID_MIN,
  LOGIN_ID_PATTERN,
  MAX_VIEWERS_PER_ADD,
  MAX_VIEWERS_PER_CLIENT,
  PASSWORD_ALPHABET,
  PASSWORD_LENGTH,
  VIEWER_EMAIL_DOMAIN,
} from "../constants/viewer-login.js";
import { AppError } from "../../../shared/errors/app-error.js";
import {
  LoginIdHasAccountError,
  LoginIdTakenError,
  TooManyViewersError,
  ViewerInvalidError,
  ViewerNotFoundError,
} from "../errors/viewers.errors.js";
import type {
  ActivityRecorder,
  AddViewersResult,
  HotelLookup,
  NewViewerInput,
  ViewerRowProblem,
  ViewerAccess,
  ViewerAccount,
  ViewerAccountStore,
  ViewerActor,
  ViewersPage,
  ViewersPort,
  ViewerView,
  ViewerWithPassword,
} from "../types/viewers.types.js";

export interface PasswordHasher {
  hash(plain: string): Promise<string>;
}

type ViewerUsers = Pick<UsersPort, "createViewer" | "removeTeamMember" | "emailsInUse" | "updateTeamMember">;

/** Passwords typed by a person: 8 to 100 characters. */
export const TYPED_PASSWORD_MIN = 8;
const TYPED_PASSWORD_MAX = 100;

/** Everything: every property and area, now and added later. */
export const FULL_ACCESS: ViewerAccess = { hids: null, areas: null };

/**
 * The view-only logins of a client: made, given a new password, limited to some properties and
 * areas, switched on/off and removed by Eazotel staff (admin console) or by the hotel's owner /
 * admins (dashboard). See README.md.
 *
 * Each login is two records, written together:
 * - `viewer_accounts` (this module): Login ID, name, bcrypt password, access, on/off, token version;
 * - a `Zucks_users` row (role "viewer", email <loginId>@view.invalid, an accesskey no password
 *   matches): what gian and nexon resolve the client from when the gateway reads for it. Its
 *   properties and menu flags follow the login's access.
 *
 * Every change is written to the hotel's activity log.
 */
export class ViewerAccountsService implements ViewersPort {
  constructor(
    private readonly store: ViewerAccountStore,
    private readonly users: ViewerUsers,
    private readonly hotels: HotelLookup,
    private readonly passwords: PasswordHasher,
    private readonly activity: ActivityRecorder,
    /** called after a change, so the gateway forgets a cached session at once */
    private readonly onChange: (accountId: string) => void = () => {},
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---- rules (static, unit-tested) ----

  /** "Spectra Media Pvt." -> "spectramediapvt" (letters and digits only, accents dropped). */
  static slug(text: string, max: number): string {
    return text
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .slice(0, max);
  }

  static normalizeLoginId(value: string): string {
    return value.trim().toLowerCase();
  }

  /** An email-shaped Login ID (name@company.com) rather than a short one (spectra.northwellness). */
  static isEmailLoginId(loginId: string): boolean {
    return loginId.includes("@");
  }

  /** null when fine, else what is wrong (shown to the person typing it). Expects a normalized ID. */
  static loginIdProblem(loginId: string): string | null {
    if (loginId.length < LOGIN_ID_MIN || loginId.length > LOGIN_ID_MAX)
      return `The login ID must be ${LOGIN_ID_MIN} to ${LOGIN_ID_MAX} characters`;
    if (ViewerAccountsService.isEmailLoginId(loginId)) {
      if (!LOGIN_EMAIL_PATTERN.test(loginId)) return "This is not a valid email address, e.g. name@company.com";
      return null;
    }
    if (!LOGIN_ID_PATTERN.test(loginId))
      return "Use an email address (name@company.com) or two words joined by a dot with only letters, digits and hyphens (spectra.northwellness)";
    return null;
  }

  /** The Zucks_users email of a Login ID: never a real mailbox (see constants/viewer-login.ts). */
  static emailOf(loginId: string): string {
    return `${loginId.replace("@", EMAIL_AT_MARK)}@${VIEWER_EMAIL_DOMAIN}`;
  }

  /**
   * A name for a login made without one: "ashoo.bhatnaggar@spectrahospitality.com" ->
   * "Ashoo Bhatnaggar", "spectra.northwellness" -> "Spectra".
   */
  static nameFor(loginId: string): string {
    const head = ViewerAccountsService.isEmailLoginId(loginId) ? loginId.split("@")[0]! : loginId.split(".")[0]!;
    const words = head
      .split(/[._+%'-]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
    const name = words.join(" ").slice(0, 60).trim();
    return name.length >= 2 ? name : loginId.slice(0, 60);
  }

  /** 14 characters from an alphabet without look-alikes (0/O, 1/l/I). */
  static generatePassword(): string {
    let password = "";
    for (let i = 0; i < PASSWORD_LENGTH; i += 1) password += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
    return password;
  }

  static passwordProblem(password: string): string | null {
    if (password.length < TYPED_PASSWORD_MIN) return `The password must be at least ${TYPED_PASSWORD_MIN} characters`;
    if (password.length > TYPED_PASSWORD_MAX) return `The password must be at most ${TYPED_PASSWORD_MAX} characters`;
    if (password.trim() !== password) return "The password can't start or end with a space";
    return null;
  }

  /** The menu flags of the given areas (null = all), never Team management. */
  static scopeFor(areas: ViewerAreaId[] | null): Record<string, boolean> {
    const chosen = new Set<ViewerAreaId>(areas ?? VIEWER_AREA_IDS);
    const scope: Record<string, boolean> = Object.fromEntries(ACCESS_SCOPE_KEYS.map((k) => [k, false]));
    for (const area of VIEWER_AREAS) {
      if (!chosen.has(area.id)) continue;
      for (const key of area.keys) scope[key] = true;
      for (const key of AREA_EXTRA_FLAGS[area.id] ?? []) scope[key] = true;
    }
    scope.usermanagement = false;
    return scope;
  }

  /** The client's properties the login may open (all when hids is null), each with the area flags. */
  static locations(properties: { hid: string }[], access: ViewerAccess = FULL_ACCESS): TeamLocationInput[] {
    const allowed = access.hids ? new Set(access.hids) : null;
    const scope = ViewerAccountsService.scopeFor(access.areas);
    return properties.filter((p) => !allowed || allowed.has(p.hid)).map((p) => ({ hid: p.hid, accessScope: { ...scope } }));
  }

  /** A checked access: properties of this client only, known areas only, at least one of each. */
  static cleanAccess(access: ViewerAccess | undefined, properties: { hid: string }[]): ViewerAccess {
    if (!access) return { ...FULL_ACCESS };
    let hids: string[] | null = null;
    if (access.hids) {
      const known = new Set(properties.map((p) => p.hid));
      hids = [...new Set(access.hids.map((h) => String(h).trim()))];
      const unknown = hids.filter((h) => !known.has(h));
      if (unknown.length) throw new ViewerInvalidError(`Not a property of this client: ${unknown.join(", ")}`);
      if (hids.length === 0) throw new ViewerInvalidError("Pick at least one property");
      // every property picked = all, so properties added later are included too
      if (hids.length === known.size) hids = null;
    }
    let areas: ViewerAreaId[] | null = null;
    if (access.areas) {
      const unknown = access.areas.filter((a) => !(VIEWER_AREA_IDS as string[]).includes(a));
      if (unknown.length) throw new ViewerInvalidError(`Unknown area: ${unknown.join(", ")}`);
      areas = [...new Set(access.areas)];
      if (areas.length === 0) throw new ViewerInvalidError("Pick at least one area");
      if (areas.length === VIEWER_AREA_IDS.length) areas = null;
    }
    return { hids, areas };
  }

  static view(account: ViewerAccount): ViewerView {
    return {
      id: account.id,
      userId: account.userId,
      loginId: account.loginId,
      name: account.name,
      enabled: account.enabled,
      access: account.access,
      createdAt: account.createdAt,
      createdBy: account.createdBy,
      lastLoginAt: account.lastLoginAt,
      passwordChangedAt: account.passwordChangedAt,
    };
  }

  // ---- ViewersPort ----

  async list(ndid: string): Promise<ViewerView[]> {
    return (await this.store.listByNdid(ndid)).map((a) => ViewerAccountsService.view(a));
  }

  async page(ndid: string): Promise<ViewersPage> {
    const [hotel, viewers] = await Promise.all([this.hotels(ndid), this.list(ndid)]);
    return {
      hotelName: hotel?.hotelName ?? null,
      properties: hotel?.properties ?? [],
      areas: VIEWER_AREAS.map(({ id, label }) => ({ id, label })),
      viewers,
    };
  }

  /** `<who>.<hotel>`, made unique with -2, -3 … if needed. */
  async suggestLoginId(ndid: string, name: string): Promise<string> {
    const hotel = await this.hotels(ndid);
    const who = ViewerAccountsService.slug(name, 16) || "viewer";
    const where = ViewerAccountsService.slug(hotel?.hotelName ?? "", 20) || "hotel";
    const base = `${who}.${where}`.slice(0, LOGIN_ID_MAX - 3);
    const candidates = [base, ...Array.from({ length: 19 }, (_, i) => `${base}-${i + 2}`)];
    const taken = new Set(await this.takenOf(candidates));
    const free = candidates.find((c) => !taken.has(c));
    if (!free) throw new LoginIdTakenError(base);
    return free;
  }

  /**
   * One login. `name` may be left out when a Login ID is given (it is made from the ID); a Login
   * ID left out is made from the name (<who>.<hotel>).
   */
  async create(ndid: string, input: NewViewerInput, actor: ViewerActor, ip?: string): Promise<ViewerWithPassword> {
    const typedId = input.loginId?.trim() ? ViewerAccountsService.normalizeLoginId(input.loginId) : null;
    if (typedId) {
      const problem = ViewerAccountsService.loginIdProblem(typedId);
      if (problem) throw new ViewerInvalidError(problem);
    }
    const name = ViewerAccountsService.cleanName(input.name, typedId);
    if (name.length < 2 || name.length > 60) throw new ViewerInvalidError("The name must be 2 to 60 characters");
    const hotel = await this.hotels(ndid);
    if (!hotel) throw new ViewerInvalidError("This client has no profile yet");
    if ((await this.store.listByNdid(ndid)).length >= MAX_VIEWERS_PER_CLIENT) throw new TooManyViewersError(MAX_VIEWERS_PER_CLIENT);
    const access = ViewerAccountsService.cleanAccess(input.access, hotel.properties);

    const loginId = typedId ?? (await this.suggestLoginId(ndid, name));
    if ((await this.takenOf([loginId])).length) throw new LoginIdTakenError(loginId);
    if (await this.hasOwnAccount(loginId)) throw new LoginIdHasAccountError(loginId);

    const { password, generated } = this.passwordFor(input.password);
    const passwordHash = await this.passwords.hash(password);
    const email = ViewerAccountsService.emailOf(loginId);
    const now = this.now();

    const user = await this.users.createViewer({ ndid, email, name, locations: ViewerAccountsService.locations(hotel.properties, access) });
    let account: ViewerAccount;
    try {
      account = await this.store.create({
        ndid,
        userId: user.id,
        loginId,
        email,
        name,
        passwordHash,
        enabled: true,
        access,
        tokenVersion: 0,
        createdAt: now,
        createdBy: actor,
        lastLoginAt: null,
        passwordChangedAt: now,
      });
    } catch (error) {
      // never leave a Zucks_users row without its login
      await this.users.removeTeamMember(user.id, ndid);
      throw error;
    }

    await this.log(ndid, actor, "team.viewer_added", `Added view-only login ${loginId} (${name})`, account, ip, {
      access: ViewerAccountsService.describeAccess(access, hotel.properties),
    });
    return { viewer: ViewerAccountsService.view(account), password: generated ? password : null };
  }

  /**
   * "Add several": checks every row first; when any row has a problem nothing is made and every
   * problem is returned (so the table can mark them all at once); checkOnly stops after the check.
   * Then makes one login at a time; a row that fails meanwhile (its Login ID was taken in another
   * tab) never stops the others. `access` is for every row that has none of its own.
   */
  async createMany(
    ndid: string,
    rows: NewViewerInput[],
    options: { access?: ViewerAccess; checkOnly?: boolean },
    actor: ViewerActor,
    ip?: string,
  ): Promise<AddViewersResult> {
    if (rows.length === 0) throw new ViewerInvalidError("Add at least one login");
    if (rows.length > MAX_VIEWERS_PER_ADD) throw new ViewerInvalidError(`At most ${MAX_VIEWERS_PER_ADD} logins at a time`);
    const hotel = await this.hotels(ndid);
    if (!hotel) throw new ViewerInvalidError("This client has no profile yet");
    const existing = (await this.store.listByNdid(ndid)).length;
    if (existing + rows.length > MAX_VIEWERS_PER_CLIENT) {
      const room = Math.max(0, MAX_VIEWERS_PER_CLIENT - existing);
      throw new ViewerInvalidError(
        `A client can have at most ${MAX_VIEWERS_PER_CLIENT} view-only logins: ${existing} made, room for ${room} more`,
      );
    }

    const problems = await this.check(rows, options.access, hotel.properties);
    if (problems.length || options.checkOnly) return { rejected: problems.length > 0, problems, created: [], failed: [] };

    const result: AddViewersResult = { rejected: false, problems: [], created: [], failed: [] };
    for (const [row, input] of rows.entries()) {
      const loginId = input.loginId?.trim() ? ViewerAccountsService.normalizeLoginId(input.loginId) : null;
      const access = input.access ?? options.access;
      try {
        const made = await this.create(ndid, { ...input, ...(access ? { access } : {}) }, actor, ip);
        result.created.push({ row, ...made });
      } catch (error) {
        const code = error instanceof AppError ? error.code : "VIEWER_SAVE_FAILED";
        const message = error instanceof Error ? error.message : "Could not save";
        result.failed.push({ row, loginId, code, message });
      }
    }
    return result;
  }

  async resetPassword(ndid: string, id: string, actor: ViewerActor, ip?: string, typed?: string): Promise<ViewerWithPassword> {
    await this.find(ndid, id);
    const { password, generated } = this.passwordFor(typed);
    const account = await this.store.update(
      id,
      ndid,
      { passwordHash: await this.passwords.hash(password), passwordChangedAt: this.now() },
      { bumpVersion: true },
    );
    if (!account) throw new ViewerNotFoundError();
    this.onChange(id);
    const how = generated ? "New password made" : "Password changed";
    await this.log(ndid, actor, "team.viewer_password_reset", `${how} for view-only login ${account.loginId}`, account, ip, {
      typed: !generated,
    });
    return { viewer: ViewerAccountsService.view(account), password: generated ? password : null };
  }

  async setAccess(ndid: string, id: string, input: ViewerAccess, actor: ViewerActor, ip?: string): Promise<ViewerView> {
    const before = await this.find(ndid, id);
    const hotel = await this.hotels(ndid);
    const properties = hotel?.properties ?? [];
    const access = ViewerAccountsService.cleanAccess(input, properties);
    // the menu (Zucks_users) first: the gateway reads viewer_accounts, so a failure here changes nothing
    const row = await this.users.updateTeamMember(before.userId, ndid, { locations: ViewerAccountsService.locations(properties, access) });
    if (!row) throw new ViewerNotFoundError();
    // signed-in sessions end: the dashboard keeps the menu of its sign-in
    const account = await this.store.update(id, ndid, { access }, { bumpVersion: true });
    if (!account) throw new ViewerNotFoundError();
    this.onChange(id);
    await this.log(ndid, actor, "team.viewer_access_changed", `Changed what view-only login ${account.loginId} can see`, account, ip, {
      from: ViewerAccountsService.describeAccess(before.access, properties),
      to: ViewerAccountsService.describeAccess(access, properties),
    });
    return ViewerAccountsService.view(account);
  }

  async setEnabled(ndid: string, id: string, enabled: boolean, actor: ViewerActor, ip?: string): Promise<ViewerView> {
    const before = await this.find(ndid, id);
    if (before.enabled === enabled) return ViewerAccountsService.view(before);
    // switching off ends every sign-in at once
    const account = await this.store.update(id, ndid, { enabled }, { bumpVersion: !enabled });
    if (!account) throw new ViewerNotFoundError();
    this.onChange(id);
    const verb = enabled ? "Switched on" : "Switched off";
    await this.log(ndid, actor, enabled ? "team.viewer_enabled" : "team.viewer_disabled", `${verb} view-only login ${account.loginId}`, account, ip);
    return ViewerAccountsService.view(account);
  }

  async remove(ndid: string, id: string, actor: ViewerActor, ip?: string): Promise<ViewerView> {
    const account = await this.find(ndid, id);
    await this.store.remove(id, ndid);
    await this.users.removeTeamMember(account.userId, ndid);
    this.onChange(id);
    await this.log(ndid, actor, "team.viewer_removed", `Removed view-only login ${account.loginId} (${account.name})`, account, ip);
    return ViewerAccountsService.view(account);
  }

  // ---- helpers ----

  /** The name typed (spaces tidied), else one made from the Login ID; "" when neither. */
  private static cleanName(name: string | undefined, loginId: string | null): string {
    const typed = (name ?? "").trim().replace(/\s+/g, " ");
    if (typed) return typed;
    return loginId ? ViewerAccountsService.nameFor(loginId) : "";
  }

  /** Every problem of an "Add several", row by row (rows count from 0). */
  private async check(
    rows: NewViewerInput[],
    access: ViewerAccess | undefined,
    properties: { hid: string }[],
  ): Promise<ViewerRowProblem[]> {
    const problems: ViewerRowProblem[] = [];
    const seen = new Map<string, number>();
    const ids: { row: number; loginId: string }[] = [];
    for (const [row, input] of rows.entries()) {
      const loginId = input.loginId?.trim() ? ViewerAccountsService.normalizeLoginId(input.loginId) : null;
      if (loginId) {
        const problem = ViewerAccountsService.loginIdProblem(loginId);
        const first = seen.get(loginId);
        if (problem) problems.push({ row, field: "loginId", message: problem });
        else if (first !== undefined) problems.push({ row, field: "loginId", message: `Same login ID as row ${first + 1}` });
        else {
          seen.set(loginId, row);
          ids.push({ row, loginId });
        }
      }
      const name = ViewerAccountsService.cleanName(input.name, loginId);
      if (!name) problems.push({ row, field: "name", message: "Give a name or a login ID" });
      else if (name.length < 2 || name.length > 60) problems.push({ row, field: "name", message: "The name must be 2 to 60 characters" });
      if (input.password) {
        const problem = ViewerAccountsService.passwordProblem(input.password);
        if (problem) problems.push({ row, field: "password", message: problem });
      }
      try {
        ViewerAccountsService.cleanAccess(input.access ?? access, properties);
      } catch (error) {
        problems.push({ row, field: "access", message: error instanceof Error ? error.message : "Check what it can see" });
      }
    }
    if (ids.length) {
      const taken = new Set(await this.takenOf(ids.map((i) => i.loginId)));
      const owned = new Set(await this.ownAccounts(ids.map((i) => i.loginId)));
      for (const { row, loginId } of ids) {
        if (taken.has(loginId)) problems.push({ row, field: "loginId", message: `The login ID ${loginId} is already used` });
        else if (owned.has(loginId)) problems.push({ row, field: "loginId", message: new LoginIdHasAccountError(loginId).message });
      }
    }
    return problems.sort((a, b) => a.row - b.row);
  }

  /**
   * An email Login ID that is already a real Eazotel account's email (an owner or team member).
   * Refused: the sign-in page tries the normal sign-in first, so the two would be mixed up.
   */
  private async hasOwnAccount(loginId: string): Promise<boolean> {
    return (await this.ownAccounts([loginId])).length > 0;
  }

  private async ownAccounts(loginIds: string[]): Promise<string[]> {
    const emails = loginIds.filter((id) => ViewerAccountsService.isEmailLoginId(id));
    if (!emails.length) return [];
    const inUse = new Set((await this.users.emailsInUse(emails)).map((e) => e.toLowerCase()));
    return emails.filter((e) => inUse.has(e));
  }

  /** "All properties · Leads, Calls" — short words for the activity log. */
  static describeAccess(access: ViewerAccess, properties: { hid: string; name: string | null }[]): string {
    const names = new Map(properties.map((p) => [p.hid, p.name ?? p.hid]));
    const where = access.hids ? access.hids.map((h) => names.get(h) ?? h).join(", ") : "All properties";
    const labels = new Map(VIEWER_AREAS.map((a) => [a.id, a.label]));
    const what = access.areas ? access.areas.map((a) => labels.get(a) ?? a).join(", ") : "all areas";
    return `${where} · ${what}`.slice(0, 300);
  }

  private passwordFor(typed: string | undefined): { password: string; generated: boolean } {
    if (typed === undefined || typed === "") return { password: ViewerAccountsService.generatePassword(), generated: true };
    const problem = ViewerAccountsService.passwordProblem(typed);
    if (problem) throw new ViewerInvalidError(problem);
    return { password: typed, generated: false };
  }

  private async find(ndid: string, id: string): Promise<ViewerAccount> {
    const account = await this.store.findById(id);
    if (!account || account.ndid !== ndid) throw new ViewerNotFoundError();
    return account;
  }

  /** Login IDs already used by a view-only login, or whose email is any account's email. */
  private async takenOf(loginIds: string[]): Promise<string[]> {
    const [logins, emails] = await Promise.all([
      this.store.loginIdsTaken(loginIds),
      this.users.emailsInUse(loginIds.map((id) => ViewerAccountsService.emailOf(id))),
    ]);
    const byEmail = new Set(emails.map((e) => e.toLowerCase()));
    return [...new Set([...logins, ...loginIds.filter((id) => byEmail.has(ViewerAccountsService.emailOf(id)))])];
  }

  private async log(
    ndid: string,
    actor: ViewerActor,
    action: string,
    summary: string,
    account: ViewerAccount,
    ip?: string,
    extra: Record<string, string | boolean> = {},
  ): Promise<void> {
    const who: ActivityActor = { kind: actor.kind, id: actor.id, email: actor.email, name: actor.name };
    await this.activity([
      {
        ndid,
        hid: null,
        actor: who,
        source: actor.kind === "staff" ? "admin" : "dashboard",
        action,
        summary,
        details: { viewer: account.loginId, name: account.name, ...extra },
        ip: ip ?? null,
      },
    ]);
  }
}
