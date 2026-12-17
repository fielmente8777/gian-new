import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";

import { buildStay } from "../domain/booking-rules.js";
import { ProviderError } from "../errors/hotel-booking.errors.js";
import type { HotelBookingService } from "../services/hotel-booking.service.js";
import type { HotelInfo, StayRequest, Tenant } from "../types/booking-provider.types.js";
import type { BookingState } from "../types/booking-state.types.js";

/**
 * The agent's booking tools (LangChain, zod-validated inputs). They run for the hotel and the
 * booking of the chat session they were built for: the tenant, the booking reference and its
 * access token come from the server, never from the AI model's arguments.
 *
 * Only READ_ONLY_TOOLS are ever offered to the AI model. The others (create a booking, a
 * payment order, cancel, change) run only from the booking graph's own steps, after the guest
 * confirmed a summary in a later message.
 */

export interface ToolContext {
  tenant: Tenant;
  hotel: HotelInfo;
  /** the chat's booking state right now */
  state: () => BookingState;
}

export type ToolOutcome<T = unknown> = { success: true; data: T } | { success: false; error: { code: string; message: string } };

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("YYYY-MM-DD");
const stayShape = {
  checkIn: date.describe("Check-in date, YYYY-MM-DD"),
  checkOut: date.describe("Check-out date, YYYY-MM-DD"),
  adults: z.number().int().min(1).max(40).describe("Number of adults"),
  children: z.number().int().min(0).max(10).default(0).describe("Number of children"),
  childAges: z.array(z.number().int().min(0).max(17)).max(10).default([]).describe("Age of each child"),
  rooms: z.number().int().min(1).max(10).optional().describe("Rooms wanted, if the guest said"),
};
const staySchema = z.object(stayShape);
const roomSchema = z.object({ ...stayShape, roomTypeId: z.string().min(1).max(10).describe("Room type id from check_room_availability") });
const pricingSchema = z.object({
  ...stayShape,
  roomTypeId: z.string().min(1).max(10).describe("Room type id from check_room_availability"),
  ratePlanId: z.string().min(1).max(40).describe("Rate plan id from check_room_availability"),
  promoCode: z.string().trim().max(30).optional().describe("Coupon code, only if the guest gave one"),
});

const ok = <T>(data: T): string => JSON.stringify({ success: true, data } satisfies ToolOutcome<T>);
const fail = (code: string, message: string): string => JSON.stringify({ success: false, error: { code, message } } satisfies ToolOutcome);

async function guarded(fn: () => Promise<string>): Promise<string> {
  try {
    return await fn();
  } catch (err) {
    const e = err instanceof ProviderError ? err : ProviderError.unavailable();
    return fail(e.code, e.message);
  }
}

function stayFrom(args: z.infer<typeof staySchema>, hotel: HotelInfo): StayRequest {
  const stay = buildStay(
    {
      step: "collecting_stay",
      intent: null,
      turn: 0,
      customerConfirmation: false,
      checkIn: args.checkIn,
      checkOut: args.checkOut,
      adults: args.adults,
      children: Math.max(args.children, args.childAges.length),
      childAges: args.childAges,
      ...(args.rooms ? { rooms: args.rooms } : {}),
    },
    hotel.limits,
  );
  if (!stay) throw new ProviderError("INVALID_GUESTS", "Give each child's age.");
  return stay;
}

export function createBookingTools(service: HotelBookingService, ctx: ToolContext) {
  const t = ctx.tenant;
  const booking = () => {
    const b = ctx.state().booking;
    if (!b) throw new ProviderError("NO_BOOKING", "No booking has been made in this chat yet.");
    return b;
  };

  return {
    get_hotel_details: tool(async () => guarded(async () => ok(await service.hotel(t))), {
      name: "get_hotel_details",
      description:
        "The hotel's details: address, check-in and check-out times, policies, contact, payment options and current offers. Use it for questions about the hotel.",
      schema: z.object({}),
    }),

    get_room_types: tool(async () => guarded(async () => ok(await service.roomTypes(t))), {
      name: "get_room_types",
      description: "The hotel's room types: name, beds, size, how many guests, amenities. No prices or availability.",
      schema: z.object({}),
    }),

    check_room_availability: tool(
      async (args) =>
        guarded(async () => {
          const r = await service.availability(t, stayFrom(args, ctx.hotel));
          return ok(r);
        }),
      {
        name: "check_room_availability",
        description:
          "Live availability, rate plans and nightly prices (before tax) for a stay. Call it before saying anything about availability or prices for dates. Never guess.",
        schema: staySchema,
      },
    ),

    get_rate_plans: tool(async (args) => guarded(async () => ok(await service.ratePlans(t, stayFrom(args, ctx.hotel), args.roomTypeId))), {
      name: "get_rate_plans",
      description: "The rate plans of one room type for a stay: meals included, cancellation terms and nightly price before tax.",
      schema: roomSchema,
    }),

    get_room_pricing: tool(
      async (args, config) =>
        guarded(async () => {
          const stay = stayFrom(args, ctx.hotel);
          const quote = await service.pricing(t, stay, { roomTypeId: args.roomTypeId, ratePlanId: args.ratePlanId, qty: stay.rooms.length }, args.promoCode);
          // The token is what books. Only the booking graph gets it (a server-side config flag
          // the AI model can't set); the model's own calls see the price without it.
          if (config?.configurable?.includeQuoteToken === true) return ok(quote);
          const { quoteToken: _token, ...visible } = quote;
          return ok(visible);
        }),
      {
        name: "get_room_pricing",
        description: "The exact final price of a room and rate plan for a stay, from the hotel's system: taxes, discount, total and payment options.",
        schema: pricingSchema,
      },
    ),

    validate_coupon: tool(
      async (args) =>
        guarded(async () => {
          const stay = stayFrom(args, ctx.hotel);
          return ok(await service.coupon(t, stay, { roomTypeId: args.roomTypeId, ratePlanId: args.ratePlanId, qty: stay.rooms.length }, args.code));
        }),
      {
        name: "validate_coupon",
        description: "Checks a coupon code for a room, rate plan and stay, and returns the discount and new total.",
        schema: pricingSchema.omit({ promoCode: true }).extend({ code: z.string().trim().min(2).max(30) }),
      },
    ),

    create_booking: tool(
      async (args) =>
        guarded(async () => {
          const result = await service.create(
            t,
            {
              quoteToken: args.quoteToken,
              paymentOption: args.paymentOption,
              guest: args.guest,
              ...(args.specialRequests ? { specialRequests: args.specialRequests } : {}),
            },
            args.idempotencyKey,
          );
          return ok(result);
        }),
      {
        name: "create_booking",
        description: "Creates the reservation from a confirmed quote. Booking graph only: never offered to the AI model.",
        schema: z.object({
          quoteToken: z.string().min(20).max(100),
          paymentOption: z.enum(["full", "part", "hotel"]),
          guest: z.object({ fullName: z.string().min(2).max(120), phone: z.string().min(10).max(30), email: z.email().max(200) }),
          specialRequests: z.string().max(500).optional(),
          idempotencyKey: z.string().regex(/^[\w-]{8,100}$/),
        }),
      },
    ),

    get_booking_details: tool(
      async () =>
        guarded(async () => {
          const b = booking();
          return ok(await service.details(t, b.bookingRef, b.accessToken));
        }),
      {
        name: "get_booking_details",
        description: "The booking made in this chat: dates, rooms, total, paid, due and status.",
        schema: z.object({}),
      },
    ),

    get_payment_link: tool(
      async () =>
        guarded(async () => {
          const b = booking();
          return ok(await service.paymentOrder(t, b.bookingRef, b.accessToken));
        }),
      {
        name: "get_payment_link",
        description: "A new payment window for this chat's unpaid booking. Booking graph only.",
        schema: z.object({}),
      },
    ),

    verify_payment: tool(
      async () =>
        guarded(async () => {
          const b = booking();
          return ok(await service.verifyPayment(t, b.bookingRef, b.accessToken));
        }),
      {
        name: "verify_payment",
        description: "Whether this chat's booking is paid, as the hotel's payment account reports it. Never say a payment succeeded without it.",
        schema: z.object({}),
      },
    ),

    cancel_booking: tool(
      async () =>
        guarded(async () => {
          const b = booking();
          return ok(await service.cancel(t, b.bookingRef, b.accessToken));
        }),
      {
        name: "cancel_booking",
        description: "Cancels this chat's booking, where the booking system allows it from chat. Booking graph only.",
        schema: z.object({ reason: z.string().max(300).optional() }),
      },
    ),

    modify_booking: tool(
      async () =>
        guarded(async () => {
          const b = booking();
          return ok(await service.modify(t, b.bookingRef, b.accessToken));
        }),
      {
        name: "modify_booking",
        description: "Changes this chat's booking, where the booking system allows it. Booking graph only.",
        schema: z.object({ change: z.string().max(300) }),
      },
    ),
  };
}

export type BookingTools = ReturnType<typeof createBookingTools>;
export type BookingToolName = keyof BookingTools;

/** The tools the AI model may call by itself: reads only. */
export const READ_ONLY_TOOLS = [
  "get_hotel_details",
  "get_room_types",
  "check_room_availability",
  "get_rate_plans",
  "get_room_pricing",
  "validate_coupon",
  "get_booking_details",
  "verify_payment",
] as const satisfies readonly BookingToolName[];

export const readOnlyTools = (tools: BookingTools): StructuredToolInterface[] => READ_ONLY_TOOLS.map((name) => tools[name] as StructuredToolInterface);

/**
 * Runs a tool from the graph and reads its answer. Arguments still go through the tool's zod
 * schema; a schema refusal comes back as INVALID_INPUT, never as an exception.
 */
export async function invokeTool<T>(
  t: StructuredToolInterface,
  args: Record<string, unknown>,
  configurable?: Record<string, unknown>,
): Promise<ToolOutcome<T>> {
  try {
    // the tool's own zod schema checks the arguments at run time
    const raw: unknown = await t.invoke(args as never, configurable ? { configurable } : undefined);
    return JSON.parse(String(raw)) as ToolOutcome<T>;
  } catch {
    return { success: false, error: { code: "INVALID_INPUT", message: "Some booking details are missing or not valid." } };
  }
}
