import { randomUUID } from "node:crypto";

import { BadRequestError, NotFoundError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import type { Doc, LeadsStore } from "../types/leads.types.js";

export interface ContactInput {
  name: string;
  email: string;
  phone: string;
  source: string | null;
}

/**
 * Contacts (nexon's Contact collection; gian lists them a page at a time) and the job
 * applications sent from the hotel's website (Careers). Account-wide, like nexon: any signed-in
 * user of the account.
 */
export class ContactsService {
  constructor(
    private readonly store: LeadsStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async add(ctx: AuthContext, input: ContactInput): Promise<Doc> {
    const doc: Doc = {
      ndid: ctx.ndid,
      guest_id: randomUUID(),
      name: input.name,
      email: input.email,
      phone: input.phone,
      added_from: input.source,
      created_at: this.now(),
    };
    const id = await this.store.insertContact(doc);
    return { _id: id, ...doc };
  }

  async update(ctx: AuthContext, id: string, changes: Partial<ContactInput>): Promise<{ id: string }> {
    const set: Doc = {};
    if (changes.name !== undefined) set.name = changes.name;
    if (changes.email !== undefined) set.email = changes.email;
    if (changes.phone !== undefined) set.phone = changes.phone;
    if (changes.source !== undefined) set.added_from = changes.source;
    if (Object.keys(set).length === 0) throw new BadRequestError("Nothing to change", { code: "NOTHING_TO_CHANGE" });
    if (!(await this.store.updateContact(ctx.ndid, id, set))) throw new NotFoundError("No such contact", { code: "CONTACT_NOT_FOUND" });
    return { id };
  }

  async remove(ctx: AuthContext, id: string): Promise<{ deleted: true }> {
    if (!(await this.store.deleteContact(ctx.ndid, id))) throw new NotFoundError("No such contact", { code: "CONTACT_NOT_FOUND" });
    return { deleted: true };
  }

  applications(ctx: AuthContext): Promise<Doc[]> {
    return this.store.applications(ctx.ndid);
  }
}
