import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { emailField, newPasswordField } from "./fields.js";

// Requests of the emailed-code steps: login, sign-up and password reset.

const challengeIdField = z
  .uuid({ error: "challengeId is not valid" })
  .meta({ description: "from the step-1 answer", example: "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed" });

const codeField = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit code from the email")
  .meta({ example: "482913" });

export class RequestCodeDto extends BaseDto {
  static override readonly schema = z.object({ email: emailField });
}
export type RequestCodeBody = z.infer<typeof RequestCodeDto.schema>;

export class VerifyCodeDto extends BaseDto {
  static override readonly schema = z.object({ challengeId: challengeIdField, code: codeField });
}
export type VerifyCodeBody = z.infer<typeof VerifyCodeDto.schema>;

export class ResendCodeDto extends BaseDto {
  static override readonly schema = z.object({ challengeId: challengeIdField });
}
export type ResendCodeBody = z.infer<typeof ResendCodeDto.schema>;

export class ResetPasswordDto extends BaseDto {
  static override readonly schema = z.object({
    challengeId: challengeIdField,
    code: codeField,
    newPassword: newPasswordField,
  });
}
export type ResetPasswordBody = z.infer<typeof ResetPasswordDto.schema>;

export class SessionParamsDto extends BaseDto {
  static override readonly schema = z.object({
    sessionId: z.uuid({ error: "sessionId is not valid" }).meta({ description: "`sessionId` from GET /auth/sessions" }),
  });
}
export type SessionParams = z.infer<typeof SessionParamsDto.schema>;
