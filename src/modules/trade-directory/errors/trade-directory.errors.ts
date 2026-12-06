import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TooManyRequestsError,
  UnprocessableError,
} from "../../../shared/errors/http-errors.js";

// Stable codes: the dashboard and the console switch on `code`, never on the message.

export class PartnerNotFoundError extends NotFoundError {
  constructor() {
    super("This contact was not found.", { code: "PARTNER_NOT_FOUND" });
  }
}

export class DirectoryAccessRequiredError extends ForbiddenError {
  constructor() {
    super("Request access to the Trade Directory first.", { code: "DIRECTORY_ACCESS_REQUIRED" });
  }
}

export class AccessNotFoundError extends NotFoundError {
  constructor() {
    super("This client has no Trade Directory access yet. Approve it first.", { code: "ACCESS_NOT_FOUND" });
  }
}

export class ImportNotFoundError extends NotFoundError {
  constructor() {
    super("This import was not found.", { code: "IMPORT_NOT_FOUND" });
  }
}

export class ImportBusyError extends ConflictError {
  constructor() {
    super("Another import into this list is still running. Wait for it to finish.", { code: "IMPORT_BUSY" });
  }
}

export class ImportClosedError extends ConflictError {
  constructor() {
    super("This import has already finished. Start a new one.", { code: "IMPORT_CLOSED" });
  }
}

export class BadSheetLinkError extends BadRequestError {
  constructor(message = "Use a Google Sheets link shared as \"Anyone with the link\", or a link to a .csv file.") {
    super(message, { code: "BAD_SHEET_LINK" });
  }
}

export class SheetFetchError extends UnprocessableError {
  constructor(message: string) {
    super(message, { code: "SHEET_FETCH_FAILED" });
  }
}

export class EmptyPartnerError extends BadRequestError {
  constructor() {
    super("Add at least a name and a phone, email, website or Instagram.", { code: "PARTNER_EMPTY" });
  }
}

export class ChannelNotReadyError extends UnprocessableError {
  constructor(reason: string) {
    super(reason, { code: "CHANNEL_NOT_READY" });
  }
}

export class NoRecipientsError extends UnprocessableError {
  constructor() {
    super("None of the selected contacts can be reached on this channel.", { code: "NO_RECIPIENTS" });
  }
}

export class NotEnoughCreditsError extends UnprocessableError {
  constructor(needed: number) {
    super(`This needs ${needed} credits. Top up your credits and try again.`, { code: "NOT_ENOUGH_CREDITS" });
  }
}

export class MergeNotAllowedError extends BadRequestError {
  constructor(message: string) {
    super(message, { code: "MERGE_NOT_ALLOWED" });
  }
}

export class NotEnoughWhatsappBalanceError extends UnprocessableError {
  constructor(needed: number, balance: number) {
    super(
      `This costs ₹${needed.toLocaleString("en-IN")} and your WhatsApp wallet has ₹${balance.toLocaleString("en-IN")}. Recharge the WhatsApp wallet or pick fewer partners.`,
      { code: "NOT_ENOUGH_WHATSAPP_BALANCE" },
    );
  }
}

export class NoWhatsappWalletError extends UnprocessableError {
  constructor() {
    super("WhatsApp messages are paid from this property's WhatsApp wallet. Connect WhatsApp for it first.", {
      code: "NO_WHATSAPP_WALLET",
    });
  }
}

export class OutreachBusyError extends TooManyRequestsError {
  constructor() {
    super("You already have 3 campaigns waiting. Let one finish first.", { code: "OUTREACH_BUSY" });
  }
}

export class OutreachNotFoundError extends NotFoundError {
  constructor() {
    super("This campaign was not found.", { code: "OUTREACH_NOT_FOUND" });
  }
}

export class DirectoryEditOffError extends ForbiddenError {
  constructor() {
    super("Contacts of Eazotel's directory can't be edited. Ask Eazotel's team to correct it.", { code: "DIRECTORY_EDIT_OFF" });
  }
}

export class TooManySelectedError extends UnprocessableError {
  constructor(count: number, max: number) {
    super(`That covers ${count.toLocaleString("en-IN")} contacts; one action can change at most ${max.toLocaleString("en-IN")}. Narrow the filter.`, {
      code: "TOO_MANY_SELECTED",
    });
  }
}
