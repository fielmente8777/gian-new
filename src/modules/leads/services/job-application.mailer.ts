import type { Mailer } from "../../../integrations/mail/mailer.js";
import type { ApplicationNotifier, LeadsProfile, NewApplication } from "../types/leads.types.js";

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);

/** Only http(s) links become clickable; anything else is shown as text. */
const safeLink = (value: string | null) => (value && /^https?:\/\//i.test(value) ? value : null);

/**
 * Emails the hotel a new job application from its website (nexon's send_job_application_mail):
 * the applicant's details and resume link. Replies go straight to the applicant.
 */
export class JobApplicationMailer implements ApplicationNotifier {
  constructor(private readonly mailer: Mailer) {}

  async newApplication(account: LeadsProfile, app: NewApplication): Promise<void> {
    if (!account.hotelEmail) return;
    const hotel = account.hotelName || account.domain || "your hotel";
    const job = app.jobTitle || "a job";
    const rows: [string, string | null][] = [
      ["Name", app.name],
      ["Email", app.email],
      ["Phone", app.phone],
      ["Job", app.jobTitle],
      ["LinkedIn", app.linkedin],
      ["Resume", app.resumeUrl],
      ["Cover letter", app.coverLetter],
    ];
    const filled = rows.filter(([, v]) => v);

    const text = [
      `New job application for ${job} at ${hotel}, from your website.`,
      "",
      ...filled.map(([k, v]) => `${k}: ${v}`),
      "",
      "Reply to this email to answer the applicant. You can see every application in your Eazotel dashboard, under Human resources.",
      "",
      "Team Eazotel",
    ].join("\n");

    const cell = (k: string, v: string) => {
      const link = k === "Resume" || k === "LinkedIn" ? safeLink(v) : null;
      const value = link ? `<a href="${escapeHtml(link)}">${escapeHtml(v)}</a>` : escapeHtml(v).replace(/\n/g, "<br>");
      return `<tr><td style="padding:6px 12px 6px 0;color:#666;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:6px 0">${value}</td></tr>`;
    };
    const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222">
<p style="font-size:18px;font-weight:bold;margin:0 0 12px">New job application: ${escapeHtml(job)}</p>
<p>Someone applied on the ${escapeHtml(hotel)} website. Their details:</p>
<table style="border-collapse:collapse">${filled.map(([k, v]) => cell(k, v as string)).join("")}</table>
<p style="margin-top:16px">Reply to this email to answer the applicant. Every application is also in your Eazotel dashboard, under Human resources.</p>
<p>Team Eazotel</p></div>`;

    await this.mailer.send({
      to: account.hotelEmail,
      subject: `New job application: ${job}`.slice(0, 200),
      text,
      html,
      ...(app.email ? { replyTo: app.email } : {}),
      fromName: `${hotel} careers via Eazotel`,
    });
  }
}
