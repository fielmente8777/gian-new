import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
} from "../../../shared/errors/http-errors.js";

// Stable codes: the screens switch on `code`, never on the message.

export class AppAssetNotFoundError extends NotFoundError {
  constructor() {
    super("This asset was not found. It may have been deleted.", { code: "APP_ASSET_NOT_FOUND" });
  }
}

export class AppAssetKeyTakenError extends ConflictError {
  constructor(key: string) {
    super(`An asset "${key}" already exists. Use another name, or replace its file.`, { code: "APP_ASSET_KEY_TAKEN" });
  }
}

export class AppAssetLimitError extends ConflictError {
  constructor(limit: number) {
    super(`There can be at most ${limit} assets. Delete some you don't use.`, { code: "APP_ASSET_LIMIT" });
  }
}

export class AppAssetFileError extends BadRequestError {
  constructor(
    code: "ASSET_MISSING" | "ASSET_TOO_LARGE" | "ASSET_TYPE_NOT_ALLOWED" | "ASSET_SVG_UNSAFE",
    message: string,
  ) {
    super(message, { code });
  }
}

export class AppAssetUploadDisabledError extends ServiceUnavailableError {
  constructor() {
    super("File upload is not set up on this server (MEDIA_* settings)", { code: "MEDIA_UPLOAD_DISABLED" });
  }
}
