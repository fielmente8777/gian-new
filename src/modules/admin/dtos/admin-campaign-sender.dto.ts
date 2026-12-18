import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

export class ChangeCampaignSenderDto extends BaseDto {
  static override readonly schema = z.object({
    fromEmail: z.string().trim().min(3).max(254),
    /** the name guests see next to the address; leave out to keep it */
    displayName: z.string().max(120).optional(),
  });
}
export type ChangeCampaignSenderBody = z.infer<typeof ChangeCampaignSenderDto.schema>;

export const campaignSendersSchema = z.array(
  z.object({
    hid: z.string(),
    name: z.string().nullable(),
    via: z.enum(["ses", "mailbox", "eazotel"]),
    fromEmail: z.string(),
    displayName: z.string().nullable(),
    status: z.string().nullable(),
    changeableDomain: z.string().nullable(),
  }),
);
