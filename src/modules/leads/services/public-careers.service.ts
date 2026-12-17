import { ConflictError, NotFoundError } from "../../../shared/errors/http-errors.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { ApplicationNotifier, Doc, LeadsProfile, LeadsStore, RequestInfo } from "../types/leads.types.js";
import { LeadValues } from "./lead-values.js";

/** A job application sent from a hotel's website careers form. */
export interface PublicApplicationInput {
  /** which account: ndid, or the website's Eazotel domain as sites send it */
  ndid: string | null;
  hid: string | null;
  domain: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  linkedin: string | null;
  resumeUrl: string | null;
  experience: string | null;
  skills: string | null;
  portfolio: string | null;
  coverLetter: string | null;
  address: string | null;
  expectedSalary: string | null;
  availability: string | null;
  github: string | null;
  sourceUrl: string | null;
}

/**
 * The public side of job applications (no sign-in, open CORS): what hotel websites' careers
 * forms call. Replaces nexon /career/create. Saved in nexon's Careers shape (the dashboard's
 * Human resources pages read it), and the hotel gets an email, as nexon sends.
 */
export class PublicCareersService {
  constructor(
    private readonly store: LeadsStore,
    private readonly notifier: ApplicationNotifier,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async apply(input: PublicApplicationInput, request: RequestInfo): Promise<{ id: string }> {
    const account = await this.account(input);
    const phone = LeadValues.phone(input.phone) ?? input.phone;
    const jobTitle = input.jobTitle ?? "";

    if (await this.store.applicationExists(account.ndid, { email: input.email, phone, jobTitle })) {
      throw new ConflictError("You have already applied for this job", { code: "APPLICATION_EXISTS" });
    }

    const hid = input.hid && account.hids.includes(input.hid) ? input.hid : (account.hids[0] ?? null);
    const doc: Doc = {
      ndid: account.ndid,
      hid,
      name: input.name ?? "",
      email: input.email ?? "",
      contact: phone ?? "",
      jobtitle: jobTitle,
      linkedin: input.linkedin ?? "",
      // the dashboard shows the start of this link, so it is never missing
      resume_url: input.resumeUrl ?? "",
      experience: input.experience,
      skills: input.skills,
      portfolio: input.portfolio,
      cover_letter: input.coverLetter,
      address: input.address,
      expected_salary: input.expectedSalary,
      availability: input.availability,
      github: input.github,
      source_url: input.sourceUrl,
      status: "pending",
      created_at: this.now(),
      request_metadata: request,
    };
    const id = await this.store.insertApplication(doc);

    if (account.hotelEmail) {
      this.notifier
        .newApplication(account, {
          name: String(doc.name),
          email: input.email,
          phone,
          jobTitle,
          linkedin: input.linkedin,
          resumeUrl: input.resumeUrl,
          coverLetter: input.coverLetter,
        })
        .catch((err: unknown) => this.logger.warn({ err, ndid: account.ndid }, "job application saved, hotel email not sent"));
    }
    return { id };
  }

  private async account(input: PublicApplicationInput): Promise<LeadsProfile> {
    const account = input.ndid ? await this.store.profile(input.ndid) : input.domain ? await this.store.profileByDomain(input.domain) : null;
    if (!account) throw new NotFoundError("No Eazotel account for this website", { code: "LEAD_ACCOUNT_NOT_FOUND" });
    return account;
  }
}
