import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "../../../shared/errors/http-errors.js";

// Stable codes: the dashboard switches on `code`, never on the message.
// OpenAI's own refusals are CHATGPT_ADS_REFUSED (integrations/openai-ads/openai-ads-api.error.ts).

export class ChatGptAdsNotConfiguredError extends ServiceUnavailableError {
  constructor() {
    super("ChatGPT Ads is not set up on the server yet (CHATGPT_ADS_KEY_SECRET).", {
      code: "CHATGPT_ADS_NOT_CONFIGURED",
    });
  }
}

/** The account isn't connected to this client, or to a property the person may open. Same answer either way. */
export class ChatGptAdsAccountNotFoundError extends NotFoundError {
  constructor() {
    super("This ChatGPT Ads account is not connected to your property.", { code: "CHATGPT_ADS_ACCOUNT_NOT_FOUND" });
  }
}

export class ChatGptAdsAccountTakenError extends ConflictError {
  constructor(sameClient: boolean) {
    super(
      sameClient
        ? "This ad account is already connected to another of your properties. Disconnect it there first."
        : "This ad account is already connected to another business. Contact Eazotel support to move it.",
      { code: "CHATGPT_ADS_ACCOUNT_TAKEN" },
    );
  }
}

export class ChatGptAdsOwnerOnlyError extends ForbiddenError {
  constructor() {
    super("Only the account owner or an admin can connect or disconnect ChatGPT Ads.", {
      code: "CHATGPT_ADS_OWNER_ONLY",
    });
  }
}

export class ChatGptAdsPropertyError extends BadRequestError {
  constructor() {
    super("This property is not part of your account.", { code: "CHATGPT_ADS_PROPERTY_NOT_FOUND" });
  }
}

export class ChatGptAdsKeyBrokenError extends ConflictError {
  constructor() {
    super("OpenAI no longer accepts this account's key. Paste a new one under Integrations → ChatGPT Ads.", {
      code: "CHATGPT_ADS_KEY_BROKEN",
    });
  }
}

export class ChatGptAdsTooManySyncsError extends TooManyRequestsError {
  constructor(limit: number) {
    super(`This account was synced ${limit} times in the last 24 hours. It also updates by itself every day.`, {
      code: "CHATGPT_ADS_TOO_MANY_SYNCS",
    });
  }
}
