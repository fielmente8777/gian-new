import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { MAX_MESSAGE_LENGTH } from "../services/live-chat-desk.js";

const id = z.string().regex(/^[\w-]{1,64}$/);
// a detail the visitor typed oddly must never stop them from reaching a person
const detail = (max: number) => z.string().trim().max(max).catch("");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch("");

const visitor = z.object({
  name: detail(100),
  phone: detail(30),
  email: detail(120),
  checkIn: date,
  checkOut: date,
  guests: detail(20),
});
const NOBODY = { name: "", phone: "", email: "", checkIn: "", checkOut: "", guests: "" };

export class AskDto extends BaseDto {
  static override readonly schema = z.object({
    ndid: id,
    hid: id,
    sessionId: z.string().regex(/^[\w-]{6,64}$/).meta({ description: "the widget's own id: a double click rings once" }),
    visitor: visitor.catch(NOBODY),
  });
}
export type AskBody = z.infer<typeof AskDto.schema>;

export class RequestIdDto extends BaseDto {
  static override readonly schema = z.object({ id: z.uuid() });
}

const visitorKey = z.string().min(1).max(64);
const message = {
  text: z.string().trim().min(1, "Message is required").max(MAX_MESSAGE_LENGTH, `Message is too long (max ${MAX_MESSAGE_LENGTH} characters)`),
  clientId: id.meta({ description: "the sender's id for this message: a retry is not added twice" }),
};

export class VisitorKeyDto extends BaseDto {
  static override readonly schema = z.object({ visitorKey });
}
export class VisitorReadDto extends BaseDto {
  static override readonly schema = z.object({ visitorKey, after: z.number().int().min(0).default(0) });
}
export class VisitorMessageDto extends BaseDto {
  static override readonly schema = z.object({ visitorKey, ...message });
}
export class TeamMessageDto extends BaseDto {
  static override readonly schema = z.object(message);
}
