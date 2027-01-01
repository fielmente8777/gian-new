import { BusinessDay } from "../../../shared/utils/business-day.js";
import type { LeadFilters } from "../types/lead-list.types.js";

type Stage = Record<string, unknown>;

/** the "Attempted by" filter's value for leads nobody has picked up yet (same as gian) */
export const NO_ASSIGNEE = "__none";

const EMPTY = ["", "undefined", null];
/** guests who wrote on Instagram or Messenger: leads with no phone or email (gian DM_LEAD_SOURCES) */
const DM_SOURCES = ["instagram", "messenger"];
const SEARCH_FIELDS = [
  "meta.campaign_name",
  "meta.campaign_id",
  "meta.ad_name",
  "Name",
  "Email",
  "Contact",
  "instagram.username",
  "messenger.name",
  "created_from",
  "meta.form_id",
  "meta.ad_id",
  "meta.adgroup_id",
  "meta.leadgen_id",
];

/**
 * The aggregation that finds the leads matching the list filters, newest first, without paging.
 * The same rules as gian's leads list (GET /api/v1/leads/get), so the new list shows exactly the
 * leads the old one did:
 * - held leads (`heldAt`, services stopped) are never shown;
 * - the "every lead" page shows leads with a phone or an email, plus Instagram DM leads;
 * - "visitors" are the website chats with neither;
 * - "email" are the leads added as Email or sent from a page opened from an email (utm_medium=email);
 * - a lead's time is Meta's form time when it has one, else Created_at (text or Date).
 * Pure: no database, so it is unit tested.
 */
export class LeadQueryBuilder {
  static escape(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  private static oneOrMany(values: string[]): unknown {
    return values.length === 1 ? values[0] : { $in: values };
  }

  static match(f: LeadFilters): Stage {
    const stage = f.stages?.length ? { status: LeadQueryBuilder.oneOrMany(f.stages) } : {};
    const hasContact = [{ Email: { $exists: true, $nin: EMPTY } }, { Contact: { $exists: true, $nin: EMPTY } }];
    const base = { ndid: f.ndid, hId: f.hid, ...stage };

    if (!f.page) {
      return {
        ...base,
        ...(f.sources?.length ? { created_from: LeadQueryBuilder.oneOrMany(f.sources) } : {}),
        $or: [...hasContact, { created_from: { $in: DM_SOURCES } }],
      };
    }
    if (f.page === "visitors") {
      return {
        ...base,
        created_from: { $nin: DM_SOURCES },
        $and: [
          { $or: [{ Email: { $in: EMPTY } }, { Email: { $exists: false } }] },
          { $or: [{ Contact: { $in: EMPTY } }, { Contact: { $exists: false } }] },
        ],
      };
    }
    if (f.page === "eazbot") return { ...base, created_from: "eazbot", $or: hasContact };
    // website forms save "webform", so a lead from an email is known by its page address
    if (f.page === "email") {
      return { ...base, $and: [{ $or: [{ created_from: "email" }, { source_url: { $regex: "[?&]utm_medium=email(&|#|$)", $options: "i" } }] }, { $or: hasContact }] };
    }
    return { ...base, created_from: f.page };
  }

  static pipeline(f: LeadFilters): Stage[] {
    const stages: Stage[] = [{ $match: { heldAt: { $exists: false } } }];

    if (f.assignees?.length) {
      const names = f.assignees.filter((name) => name !== NO_ASSIGNEE);
      const or: Stage[] = names.length ? [{ assignee: LeadQueryBuilder.oneOrMany(names) }] : [];
      if (f.assignees.includes(NO_ASSIGNEE)) or.push({ assignee: { $in: [null, "", "Select"] } }, { assignee: { $exists: false } });
      stages.push({ $match: { $or: or } });
    }
    if (f.convertedBy) {
      stages.push({ $match: { convertedBy: { $regex: `^${LeadQueryBuilder.escape(f.convertedBy)}$`, $options: "i" } } });
    }
    if (f.hasNotes === true) stages.push({ $match: { notes: { $exists: true, $ne: [] } } });
    if (f.hasNotes === false) stages.push({ $match: { $or: [{ notes: { $exists: false } }, { notes: { $eq: [] } }] } });

    stages.push({ $match: LeadQueryBuilder.match(f) });

    stages.push({
      $addFields: {
        _metaDate: { $dateFromString: { dateString: "$meta.created_time", onError: null, onNull: null } },
        _createdDate: {
          $cond: {
            if: { $ne: [{ $type: "$meta.created_time" }, "missing"] },
            then: null,
            else: { $convert: { input: "$Created_at", to: "date", onError: null, onNull: null } },
          },
        },
      },
    });
    stages.push({ $addFields: { sortDate: { $max: ["$_metaDate", "$_createdDate"] } } });

    if (f.search) {
      const regex = { $regex: LeadQueryBuilder.escape(f.search), $options: "i" };
      stages.push({ $match: { $or: SEARCH_FIELDS.map((field) => ({ [field]: regex })) } });
    }
    if (f.from && f.to) {
      const { start, end } = BusinessDay.between(f.from, f.to);
      stages.push({ $match: { sortDate: { $gte: start, $lte: end } } });
    }

    stages.push({ $sort: { sortDate: -1, _id: -1 } });
    return stages;
  }
}
