import type { AuthContext } from "../../auth/index.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { HotelLogoPort } from "../../hotel-logo/index.js";
import type { AccountsConfig } from "../config/accounts.config.js";
import { AccountOwnerOnlyError } from "../errors/accounts.errors.js";
import type { AccountResult, AccountStore, NewAccountInput, ProvisioningStepName } from "../types/accounts.types.js";
import {
  EngineStep,
  engineLink,
  LinksStep,
  newDomain,
  newHid,
  OtaStep,
  OtpStep,
  OwnerStep,
  ProfileStep,
  type ProvisioningStep,
  type StepContext,
  TrialStep,
  WebsiteStep,
  websiteLink,
} from "./provisioning-steps.js";

/**
 * Sets up a new account in one call: everything nexon's /eazotel/createwebsite and gian's
 * /onboarding wrote, in their shapes, so nexon, gian, the websites and the engine read it as
 * before. Each step is skipped when its record already exists, so calling again after a
 * failure finishes the job and never makes a second property, website or trial.
 */
export class AccountProvisioningService {
  private readonly steps: ProvisioningStep[] = [
    new ProfileStep(),
    new WebsiteStep(),
    new EngineStep(),
    new OtaStep(),
    new LinksStep(),
    new OtpStep(),
    new TrialStep(),
    new OwnerStep(),
  ];

  constructor(
    private readonly store: AccountStore,
    private readonly config: AccountsConfig,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
    /** looks for the logo on the hotel's own website when the form sent none (after the reply) */
    private readonly logos: HotelLogoPort | null = null,
  ) {}

  async create(ctx: AuthContext, input: NewAccountInput): Promise<AccountResult> {
    if (!ctx.isAdmin) throw new AccountOwnerOnlyError();
    const ndid = ctx.ndid;

    // an existing profile decides the location id and website name; otherwise new ones
    const existing = await this.store.profile(ndid);
    const claimed = await this.store.claim({
      ndid,
      hid: existing?.hids[0] ?? (await newHid(this.store)),
      domain: existing?.domain || (await newDomain(this.store, input.hotelName)),
      ownerEmail: ctx.email,
      input,
    });
    const plan = { ndid, hid: claimed.hid, domain: claimed.domain, ownerEmail: ctx.email, input };
    const stepCtx: StepContext = { plan, store: this.store, config: this.config, now: this.now() };

    const ran: ProvisioningStepName[] = [];
    for (const step of this.steps) {
      if (await step.isDone(stepCtx)) continue;
      try {
        await step.run(stepCtx);
      } catch (error) {
        this.logger.error({ err: error, ndid, step: step.name }, "account set-up step failed");
        throw error;
      }
      await this.store.markDone(ndid, step.name, stepCtx.now);
      ran.push(step.name);
    }

    const links = await this.store.links(ndid);
    const created = ran.some((step) => step !== "owner");
    if (created) this.logger.info({ ndid, hid: plan.hid, steps: ran }, "account set up");
    // the hotel's website as Google lists it (the onboarding finder): its logo replaces the
    // stock one. In the background, so sign-up never waits; a logo already set is never replaced.
    if (ran.includes("website") && !input.logo && input.website) this.logos?.fillInBackground(ndid, plan.hid, input.website);
    return {
      ndid,
      hid: plan.hid,
      domain: plan.domain,
      links: {
        website: AccountProvisioningService.link(links?.websiteLink) ?? websiteLink(this.config, plan.domain),
        engine: AccountProvisioningService.link(links?.bookingEngineLink) ?? engineLink(this.config, ndid, plan.hid),
      },
      created,
      steps: ran,
    };
  }

  /** nexon writes the text "None" for a link the plan doesn't have */
  private static link(value: string | null | undefined): string | null {
    return value && value !== "None" ? value : null;
  }
}
