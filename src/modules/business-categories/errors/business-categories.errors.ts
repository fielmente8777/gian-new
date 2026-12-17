import { ConflictError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";

// Stable codes: the screens switch on `code`, never on the message.

export class BusinessCategoryNotFoundError extends NotFoundError {
  constructor() {
    super("This business category was not found.", { code: "BUSINESS_CATEGORY_NOT_FOUND" });
  }
}

export class BusinessCategoryNameTakenError extends ConflictError {
  constructor(name: string) {
    super(`A category called "${name}" already exists.`, { code: "BUSINESS_CATEGORY_NAME_TAKEN" });
  }
}

export class BusinessCategoryOwnerOnlyError extends ForbiddenError {
  constructor() {
    super("Only the owner or an admin of the account can change the business category.", {
      code: "BUSINESS_CATEGORY_OWNER_ONLY",
    });
  }
}
