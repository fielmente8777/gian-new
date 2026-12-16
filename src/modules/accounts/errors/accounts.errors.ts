import { ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";

export class AccountOwnerOnlyError extends ForbiddenError {
  constructor() {
    super("Only the account's admin can set up the account or add a location", { code: "ACCOUNT_ADMIN_ONLY" });
  }
}

export class AccountNotSetUpError extends NotFoundError {
  constructor() {
    super("Finish setting up the account before adding another location", { code: "ACCOUNT_NOT_SET_UP" });
  }
}
