import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const ndid = z.string().trim().min(1).max(64).meta({ description: "the hotel account (engine link ?id=)" });
const hid = z.string().trim().min(1).max(32).meta({ description: "the property (engine link ?hid=)" });
const sessionToken = z
  .string()
  .regex(/^[A-Za-z0-9_-]{32,64}$/)
  .meta({ description: "the token the first answer returned; leave out to start a chat" });

export class AgentQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid, hid });
}

const action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("select_room"), roomTypeId: z.string().min(1).max(10), ratePlanId: z.string().min(1).max(40) }),
  z.object({ type: z.literal("choose_payment"), paymentOption: z.enum(["full", "part", "hotel"]) }),
  z.object({ type: z.literal("confirm_booking"), confirmationId: z.string().uuid() }),
  z.object({ type: z.literal("reject_booking") }),
  z.object({ type: z.literal("payment_submitted") }),
  z.object({ type: z.literal("payment_dismissed") }),
  z.object({ type: z.literal("retry_payment") }),
  z.object({ type: z.literal("new_search") }),
]);

export class ChatBodyDto extends BaseDto {
  static override readonly schema = z
    .object({
      sessionToken: sessionToken.optional(),
      message: z.string().max(1000).optional().meta({ description: "what the guest typed" }),
      action: action.optional().meta({ description: "a button the guest pressed (room, payment, confirm…)" }),
    })
    .refine((b) => Boolean(b.message?.trim()) || Boolean(b.action), { message: "Send a message or an action", path: ["message"] });
}
export type ChatBody = z.infer<typeof ChatBodyDto.schema>;
