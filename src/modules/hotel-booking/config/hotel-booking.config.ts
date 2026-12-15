import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";
import { flag, positiveInt } from "../../../config/env.schemas.js";

const schema = z.object({
  /** The AI booking chat on the booking engine. false: the chat route answers AGENT_OFF. */
  HOTEL_BOOKING_AGENT_ENABLED: flag.default(true),
  /** OpenAI chat model for the agent (uses OPENAI_API_KEY from the openai section). */
  HOTEL_BOOKING_AGENT_MODEL: z.string().trim().min(1).default("gpt-4o-mini"),
  /** Most guest messages the agent answers per property per UTC day (each one is 2–4 paid AI calls). */
  HOTEL_BOOKING_AGENT_DAILY_TURNS: positiveInt.default(1500),
  /** The booking engine's address, for links the agent sends ("open in the booking engine"). */
  HOTEL_BOOKING_ENGINE_URL: z.url().default("https://engine.eazotel.com"),
  /**
   * Set: the agent books through the booking engine's public HTTP API at this address
   * (e.g. https://gn.eazotel.com/api/v1), like the booking engine website does.
   * Not set: it calls the booking-engine module inside this server (no network hop).
   */
  HOTEL_BOOKING_API_URL: z.url().optional(),
});

export const hotelBookingConfig = new ConfigSection("hotelBooking", schema);
export type HotelBookingConfig = ConfigValue<typeof hotelBookingConfig>;
