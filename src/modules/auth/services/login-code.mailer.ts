import type { Mailer } from "../../../integrations/mail/mailer.js";
import type { ChallengePurpose } from "../types/auth.types.js";

const WORDING: Record<ChallengePurpose, { subject: string; intro: string; warning: string }> = {
  login: {
    subject: "is your Eazotel sign-in code",
    intro: "Your Eazotel sign-in code is",
    warning: "If you did not try to sign in, change your password, because someone may know it.",
  },
  register: {
    subject: "is your Eazotel sign-up code",
    intro: "Welcome to Eazotel. To confirm your email address, enter this code",
    warning: "If you did not sign up for Eazotel, you can ignore this email.",
  },
  password_reset: {
    subject: "is your Eazotel password reset code",
    intro: "Your Eazotel password reset code is",
    warning: "If you did not ask to reset your password, ignore this email: your password stays the same.",
  },
};

/** The emails that carry a code. Only wording lives here; LoginCodeService decides when to send. */
export class LoginCodeMailer {
  constructor(private readonly mailer: Mailer) {}

  /** false when the mailer only prints to the logs (local development) */
  get delivers(): boolean {
    return this.mailer.delivers;
  }

  send(to: string, code: string, purpose: ChallengePurpose, ttlSeconds: number): Promise<void> {
    const { subject, intro, warning } = WORDING[purpose];
    const minutes = Math.max(1, Math.round(ttlSeconds / 60));
    const expiry = `It expires in ${minutes} ${minutes === 1 ? "minute" : "minutes"} and works once. Nobody at Eazotel will ask you for it.`;
    return this.mailer.send({
      to,
      subject: `${code} ${subject}`,
      text: [`${intro}: ${code}`, "", expiry, warning].join("\n"),
      html: `<p>${intro}:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>
<p>${expiry}</p>
<p>${warning}</p>`,
    });
  }
}
