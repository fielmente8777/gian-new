import { AppError } from "../../../shared/errors/app-error.js";

/**
 * A booking provider said no, or could not be reached. `code` is the provider's own stable
 * code when it has one (PRICE_CHANGED, ROOMS_UNAVAILABLE, BOOKINGS_OFF, QUOTE_EXPIRED …), so
 * the graph can react to it. The message is safe to show a guest; it never carries a secret.
 */
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** true when trying again later may work (timeouts, outages); never for a refusal */
    readonly retryable = false,
  ) {
    super(message);
    this.name = "ProviderError";
  }

  static notSupported(what: string): ProviderError {
    return new ProviderError("NOT_SUPPORTED", `${what} isn't possible in this chat.`);
  }

  static timeout(): ProviderError {
    return new ProviderError("PROVIDER_TIMEOUT", "The hotel's booking system is taking too long to answer.", true);
  }

  static unavailable(): ProviderError {
    return new ProviderError("PROVIDER_UNAVAILABLE", "The hotel's booking system can't be reached right now.", true);
  }
}

/** Errors the chat API answers on purpose (stable codes for the chat window). */
export class AgentError extends AppError {
  static off() {
    return new AgentError(403, "AGENT_OFF", "The booking assistant isn't available for this hotel.");
  }
  static unavailable() {
    return new AgentError(503, "AGENT_UNAVAILABLE", "The booking assistant is not available right now. Please try again shortly.");
  }
  static busy() {
    return new AgentError(409, "AGENT_BUSY", "Still working on your last message. Please wait a moment.");
  }
  static dailyLimit() {
    return new AgentError(429, "AGENT_DAILY_LIMIT", "The booking assistant is very busy today. Please book on the page or contact the hotel.");
  }
  static noInvoice() {
    return new AgentError(404, "INVOICE_NOT_FOUND", "There's no invoice for this chat yet: invoices are made for bookings paid online.");
  }
  static noInput() {
    return new AgentError(422, "EMPTY_MESSAGE", "Type a message.");
  }
}
