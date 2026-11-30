import type { MailMessage } from "../../../integrations/mail/mailer.js";
import type { WelcomeEmailJob } from "../types/team.types.js";

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/**
 * The "your Eazotel dashboard account is ready" email. It names the sign-in address and the
 * login email, and never a password: the person who added them shares that, and "Forgot
 * password" on the sign-in page always works. A forwarded copy gives nobody access.
 */
export class WelcomeEmailMessage {
  constructor(private readonly dashboardUrl: string) {}

  build(job: WelcomeEmailJob): MailMessage {
    const url = this.dashboardUrl.replace(/\/+$/, "");
    const hotel = job.hotelName ?? "your hotel";
    const hello = job.name ? `Hello ${job.name},` : "Hello,";
    const access = job.access;

    const text = [
      hello,
      "",
      `You now have an account on the Eazotel dashboard for ${hotel}.`,
      "",
      `Sign in at: ${url}`,
      `Your login email: ${job.email}`,
      "Password: the one given to you by the person who added you. If you don't have it, choose",
      `"Forgot password" on the sign-in page and we will email you a link to set one.`,
      ...(access.length ? ["", "What you can open:", ...access.map((line) => `- ${line}`)] : []),
      "",
      "If you did not expect this email, you can ignore it.",
      "",
      "Team Eazotel",
    ].join("\n");

    const esc = WelcomeEmailMessage.escape;
    const accessHtml = access.length
      ? `<p style="margin:16px 0 6px;font-size:14px;font-weight:bold">What you can open</p>` +
        `<ul style="margin:0 0 12px;padding-left:18px;font-size:14px;color:#4b5563">${access
          .map((line) => `<li style="margin:0 0 4px">${esc(line)}</li>`)
          .join("")}</ul>`
      : "";
    const html = [
      `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937">`,
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 0"><tr><td align="center">`,
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb">`,
      `<tr><td style="padding:28px 28px 8px;font-size:20px;font-weight:bold;color:#0f2744">Your Eazotel dashboard account is ready</td></tr>`,
      `<tr><td style="padding:8px 28px;font-size:15px;line-height:22px">`,
      `<p style="margin:0 0 12px">${esc(hello)}</p>`,
      `<p style="margin:0 0 16px">You now have an account on the Eazotel dashboard for <b>${esc(hotel)}</b>.</p>`,
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;margin:0 0 16px">`,
      `<tr><td style="padding:12px 16px;font-size:14px;color:#6b7280">Login email</td>`,
      `<td style="padding:12px 16px;font-size:14px;font-weight:bold;text-align:right">${esc(job.email)}</td></tr></table>`,
      `<p style="margin:0 0 20px;text-align:center"><a href="${esc(url)}" style="display:inline-block;background:#f15a24;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px">Sign in to the dashboard</a></p>`,
      `<p style="margin:0 0 12px;font-size:14px;color:#4b5563">Use the password given to you by the person who added you. Don't have it? Choose <b>Forgot password</b> on the sign-in page and we will email you a link to set one.</p>`,
      accessHtml,
      `</td></tr>`,
      `<tr><td style="padding:16px 28px 28px;font-size:12px;color:#9ca3af">If you did not expect this email, you can ignore it.<br>${esc(url)}</td></tr>`,
      `</table></td></tr></table></body></html>`,
    ].join("");

    return { to: job.email, subject: `Your Eazotel dashboard account for ${hotel}`, text, html };
  }

  private static escape(value: string): string {
    return value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c);
  }
}
