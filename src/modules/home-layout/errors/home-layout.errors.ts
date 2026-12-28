import { BadRequestError, ForbiddenError } from "../../../shared/errors/http-errors.js";

// Stable codes: the screens switch on `code`, never on the message.

export class HomeLayoutOwnerOnlyError extends ForbiddenError {
  constructor() {
    super("Only the owner or an admin of the account can change the home page.", { code: "HOME_LAYOUT_OWNER_ONLY" });
  }
}

export class HomeLayoutPropertyDeniedError extends ForbiddenError {
  constructor() {
    super("You can't open this property.", { code: "PROPERTY_ACCESS_DENIED" });
  }
}

export class HomeLayoutInvalidError extends BadRequestError {
  constructor(message: string) {
    super(message, { code: "HOME_LAYOUT_INVALID" });
  }
}
