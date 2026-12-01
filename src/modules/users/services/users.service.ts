import { randomBytes, randomUUID } from "node:crypto";

import { FULL_ACCESS_SCOPE, OWNER_ROLE, TEAM_MEMBER_ROLE, VIEWER_ROLE } from "../constants/access-scope.js";
import { UserMapper } from "../mappers/user.mapper.js";
import type { UserRepository } from "../repositories/user.repository.js";
import type {
  CreateOwnerInput,
  CreateTeamMemberInput,
  CreateViewerInput,
  TeamLocationInput,
  TeamMemberUpdate,
  UserRecord,
  UsersPort,
} from "../types/users.types.js";

/** Business rules for dashboard users. The public face of the users module (UsersPort). */
export class UsersService implements UsersPort {
  constructor(private readonly users: UserRepository) {}

  async findById(id: string): Promise<UserRecord | null> {
    const doc = await this.users.findById(id);
    return doc ? UserMapper.toRecord(doc) : null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const trimmed = email.trim();
    if (!trimmed) return null;
    const doc = (await this.users.findByEmailExact(trimmed)) ?? (await this.users.findByEmailIgnoringCase(trimmed));
    return doc ? UserMapper.toRecord(doc) : null;
  }

  ownerNdidsWithEmailDomains(domains: string[]): Promise<string[]> {
    return domains.length ? this.users.ownerNdidsWithEmailDomains(domains) : Promise.resolve([]);
  }

  ndidsByEmail(text: string, limit: number): Promise<string[]> {
    return text.trim().length >= 3 ? this.users.ndidsByEmail(text.trim(), limit) : Promise.resolve([]);
  }

  async findOwnerByNdid(ndid: string): Promise<UserRecord | null> {
    const doc = ndid.trim() ? await this.users.findOldestAdminOfTenant(ndid.trim()) : null;
    return doc ? UserMapper.toRecord(doc) : null;
  }

  async listByNdid(ndid: string): Promise<UserRecord[]> {
    if (!ndid.trim()) return [];
    return (await this.users.findAllOfTenant(ndid.trim())).map((doc) => UserMapper.toRecord(doc));
  }

  setPhone(id: string, phone: string | null, options: { onlyIfEmpty?: boolean } = {}): Promise<boolean> {
    const value = phone?.trim() || null;
    return this.users.setPhone(id, value, options.onlyIfEmpty === true);
  }

  async ownersWithoutPhone(limit: number): Promise<UserRecord[]> {
    return (await this.users.ownersWithoutPhone(limit)).map((doc) => UserMapper.toRecord(doc));
  }

  /**
   * A new account owner (self sign-up or first Google login): a new tenant id (ndid),
   * full access, written in the same shape nexon writes, so nexon can read the account.
   */
  async createOwner(input: CreateOwnerInput): Promise<UserRecord> {
    const doc = await this.users.create({
      emailId: input.email,
      ndid: randomUUID(),
      phone: input.phone ?? null,
      displayName: input.name,
      userName: input.name,
      accesskey: input.legacyPasswordHash,
      role: OWNER_ROLE,
      isAdmin: true,
      isActive: true,
      ...(input.googleId ? { google_id: input.googleId } : {}),
      accessScope: { ...FULL_ACCESS_SCOPE },
      assigned_location: [],
      createdAt: UsersService.pythonTimestamp(new Date()),
      onboarding: false,
    });
    return UserMapper.toRecord(doc);
  }

  emailsInUse(emails: string[]): Promise<string[]> {
    return this.users.emailsInUse(emails);
  }

  /**
   * A hotel team member, field for field what nexon's /user/create (test_add_user) stores:
   * role "admin", isAdmin false, an empty account-level accessScope, and per property
   * { hid, accessScope }. No isActive (nexon reads a missing one as active).
   */
  async createTeamMember(input: CreateTeamMemberInput): Promise<UserRecord> {
    const doc = await this.users.create({
      ndid: input.ndid,
      emailId: input.email,
      phone: input.phone,
      displayName: input.name,
      userName: input.name,
      accesskey: input.legacyPasswordHash,
      createdAt: UsersService.pythonTimestamp(new Date()),
      role: TEAM_MEMBER_ROLE,
      isAdmin: false,
      accessScope: {},
      assigned_location: UsersService.locations(input.locations),
    });
    return UserMapper.toRecord(doc);
  }

  /**
   * A view-only login, stored like a team member (so gian and nexon resolve its account from
   * the email) but with role "viewer" and an `accesskey` no password matches: it can never sign
   * in through nexon. Its password lives only in gian-new (viewer_accounts, bcrypt).
   */
  async createViewer(input: CreateViewerInput): Promise<UserRecord> {
    const doc = await this.users.create({
      ndid: input.ndid,
      emailId: input.email,
      phone: null,
      displayName: input.name,
      userName: input.name,
      accesskey: `!viewer:${randomBytes(16).toString("hex")}`,
      createdAt: UsersService.pythonTimestamp(new Date()),
      role: VIEWER_ROLE,
      isAdmin: false,
      accessScope: {},
      assigned_location: UsersService.locations(input.locations),
    });
    return UserMapper.toRecord(doc);
  }

  async updateTeamMember(id: string, ndid: string, changes: TeamMemberUpdate): Promise<UserRecord | null> {
    const set: Record<string, unknown> = {};
    if (changes.name !== undefined) Object.assign(set, { displayName: changes.name, userName: changes.name });
    if (changes.phone !== undefined) set.phone = changes.phone;
    if (changes.locations !== undefined) set.assigned_location = UsersService.locations(changes.locations);
    if (changes.legacyPasswordHash !== undefined) set.accesskey = changes.legacyPasswordHash;
    if (Object.keys(set).length === 0) {
      const current = await this.users.findById(id);
      return current && current.ndid === ndid ? UserMapper.toRecord(current) : null;
    }
    const doc = await this.users.updateTeamMember(id, ndid, set);
    return doc ? UserMapper.toRecord(doc) : null;
  }

  removeTeamMember(id: string, ndid: string): Promise<boolean> {
    return this.users.deleteTeamMember(id, ndid);
  }

  private static locations(locations: TeamLocationInput[]) {
    return locations.map((l) => ({ hid: l.hid, accessScope: { ...l.accessScope } }));
  }

  async linkGoogleAccount(id: string, googleId: string): Promise<void> {
    await this.users.setGoogleId(id, googleId);
  }

  getLegacyPasswordHash(id: string): Promise<string | null> {
    return this.users.getAccesskey(id);
  }

  async setLegacyPasswordHash(id: string, hash: string): Promise<void> {
    await this.users.setAccesskey(id, hash);
  }

  /** Same text format as Python's str(datetime.now()), which nexon stores in createdAt. */
  private static pythonTimestamp(date: Date): string {
    return `${date.toISOString().replace("T", " ").slice(0, 23)}000`;
  }
}
