import type { LeadView } from "../types/lead-list.types.js";

type Row = Record<string, unknown> & { _id: unknown };

/** gian's ContactUs row → LeadView. Tolerates the mixed value types older code wrote. */
export class LeadMapper {
  static toView(row: Row): LeadView {
    const meta = (row.meta ?? null) as Record<string, unknown> | null;
    const instagram = (row.instagram ?? null) as Record<string, unknown> | null;
    const sortDate = row.sortDate instanceof Date ? row.sortDate : null;
    return {
      id: String(row._id),
      hid: LeadMapper.text(row.hId) ?? "",
      name: LeadMapper.text(row.Name),
      email: LeadMapper.text(row.Email),
      phone: LeadMapper.text(row.Contact),
      subject: LeadMapper.text(row.Subject),
      message: LeadMapper.text(row.Message),
      source: LeadMapper.text(row.created_from),
      stage: LeadMapper.text(row.status),
      createdAt: sortDate ? sortDate.toISOString() : null,
      assignee: LeadMapper.assignee(row.assignee),
      convertedBy: LeadMapper.text(row.convertedBy),
      notesCount: Array.isArray(row.notes) ? row.notes.length : 0,
      campaign: meta
        ? {
            id: LeadMapper.text(meta.campaign_id),
            name: LeadMapper.text(meta.campaign_name),
            adId: LeadMapper.text(meta.ad_id),
            adName: LeadMapper.text(meta.ad_name),
            formId: LeadMapper.text(meta.form_id),
          }
        : null,
      instagramUsername: instagram ? LeadMapper.text(instagram.username) : null,
    };
  }

  /** numbers stored as numbers stay readable; "undefined" and "" (old code) are nothing */
  static text(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text === "" || text === "undefined" || text === "null" ? null : text;
  }

  /** "Select" is what the old dropdown saved for nobody */
  private static assignee(value: unknown): string | null {
    const text = LeadMapper.text(value);
    return text === "Select" ? null : text;
  }
}
