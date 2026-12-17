import type {
  CancellationTerms,
  Extra,
  Paise,
  PaymentPlan,
  PaymentSettings,
  QuoteLine,
  RatePlan,
  RoomGuests,
  TaxSlab,
} from "../types/engine.types.js";

export interface RoomStayPrice {
  subtotal: Paise;
  discount: Paise;
  tax: Paise;
  total: Paise;
  nightly: Paise[];
  taxRates: number[];
}

export interface PricedRoomLine {
  label: string;
  rate: RatePlan;
  group: RoomGuests;
}

export interface Breakdown {
  lines: QuoteLine[];
  subtotal: Paise;
  discount: Paise;
  tax: Paise;
  taxLabel: string;
  total: Paise;
}

/**
 * Every price the engine charges. The same arithmetic as the engine's src/lib/pricing.ts
 * (PricingCalculator), so the room cards and the server's quote always agree:
 * per room per night base + extra adults + paid children; an offer comes off the room price
 * before tax; the tax rate is chosen per night on the price charged; every amount is rounded
 * once, in paise, and totals are sums of rounded amounts.
 */
export class PricingCalculator {
  private readonly slabs: TaxSlab[];

  constructor(
    slabs: TaxSlab[],
    private readonly extrasTaxRate: number,
  ) {
    this.slabs = [...slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
  }

  static percentOf(amount: Paise, percent: number): Paise {
    return Math.round((amount * percent) / 100);
  }

  taxRateFor(nightPrice: Paise): number {
    return this.slabs.find((s) => s.upTo === null || nightPrice <= s.upTo)?.rate ?? 0;
  }

  nightCharge(rate: RatePlan, nightIndex: number, group: RoomGuests): Paise {
    const base = rate.nightly[nightIndex] ?? 0;
    const extraAdults = Math.max(0, group.adults - rate.baseOccupancy);
    const freeSlotsLeft = Math.max(0, rate.baseOccupancy - group.adults);
    const paidChildren = Math.max(0, group.children - freeSlotsLeft);
    return base + extraAdults * rate.extraAdultPerNight + paidChildren * rate.childPerNight;
  }

  roomStay(rate: RatePlan, group: RoomGuests, promoPercent = 0): RoomStayPrice {
    const out: RoomStayPrice = { subtotal: 0, discount: 0, tax: 0, total: 0, nightly: [], taxRates: [] };
    rate.nightly.forEach((_, i) => {
      const charged = this.nightCharge(rate, i, group);
      const discount = PricingCalculator.percentOf(charged, promoPercent);
      const taxRate = this.taxRateFor(charged - discount);
      out.nightly.push(charged);
      out.taxRates.push(taxRate);
      out.subtotal += charged;
      out.discount += discount;
      out.tax += PricingCalculator.percentOf(charged - discount, taxRate);
    });
    out.total = out.subtotal - out.discount + out.tax;
    return out;
  }

  extraAmount(extra: Extra, ctx: { adults: number; nights: number }): Paise {
    if (extra.pricing === "per_stay") return extra.price;
    if (extra.pricing === "per_night") return extra.price * ctx.nights;
    return extra.price * ctx.adults * ctx.nights;
  }

  breakdown(rooms: PricedRoomLine[], extras: Extra[], ctx: { adults: number; nights: number }, promoPercent = 0): Breakdown {
    const lines: QuoteLine[] = [];
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    const rates = new Set<number>();
    // rooms with the same rate and the same nightly prices are one line
    const grouped = new Map<string, { label: string; stay: RoomStayPrice; count: number }>();
    for (const line of rooms) {
      const stay = this.roomStay(line.rate, line.group, promoPercent);
      stay.taxRates.forEach((r) => rates.add(r));
      const key = `${line.label}|${stay.nightly.join(",")}`;
      const prev = grouped.get(key);
      if (prev) {
        prev.count += 1;
        prev.stay = { ...prev.stay, subtotal: prev.stay.subtotal + stay.subtotal, discount: prev.stay.discount + stay.discount, tax: prev.stay.tax + stay.tax, total: prev.stay.total + stay.total };
      } else {
        grouped.set(key, { label: line.label, stay, count: 1 });
      }
    }
    for (const { label, stay, count } of grouped.values()) {
      const same = stay.nightly.every((p) => p === stay.nightly[0]);
      lines.push({
        kind: "room",
        label: count > 1 ? `${count} × ${label}` : label,
        unitPrice: same ? stay.nightly[0] : undefined,
        quantity: stay.nightly.length,
        amount: stay.subtotal,
      });
      subtotal += stay.subtotal;
      discount += stay.discount;
      tax += stay.tax;
    }
    for (const extra of extras) {
      const amount = this.extraAmount(extra, ctx);
      lines.push({ kind: "extra", label: extra.name, amount });
      subtotal += amount;
      tax += PricingCalculator.percentOf(amount, this.extrasTaxRate);
      rates.add(this.extrasTaxRate);
    }
    const taxLabel = rates.size === 1 ? `${[...rates][0]}%` : "GST";
    return { lines, subtotal, discount, tax, taxLabel, total: subtotal - discount + tax };
  }

  paymentPlans(total: Paise, settings: PaymentSettings): PaymentPlan[] {
    return settings.options.map((option) => {
      if (option === "full") return { option, payNow: total, dueAtHotel: 0 };
      if (option === "hotel") return { option, payNow: 0, dueAtHotel: total };
      const deposit = settings.partAmount ?? PricingCalculator.percentOf(total, settings.partPercent ?? 25);
      const payNow = Math.min(deposit, total);
      return { option, payNow, dueAtHotel: total - payNow };
    });
  }

  firstNightCharge(rate: RatePlan, group: RoomGuests): Paise {
    const charged = this.nightCharge(rate, 0, group);
    return charged + PricingCalculator.percentOf(charged, this.taxRateFor(charged));
  }

  /** A booking is as strict as its strictest room. */
  static strictest(terms: CancellationTerms[]): CancellationTerms {
    const nonRefundable = terms.find((t) => !t.refundable);
    if (nonRefundable) return nonRefundable;
    return [...terms].sort((a, b) => (a.freeUntil ?? "").localeCompare(b.freeUntil ?? ""))[0]!;
  }
}

/** Guests per room: the URL form, checks and pairing guest groups with chosen rooms. */
export class Occupancy {
  static occupants(room: RoomGuests): number {
    return room.adults + room.children;
  }

  /** rooms → "2-8-0_2--1". The inverse of decode; same format as the engine's encodeRooms. */
  static encode(rooms: RoomGuests[]): string {
    return rooms.map((r) => `${r.adults}-${r.childAges.map((a) => a ?? 0).join(".")}-${r.infants}`).join("_");
  }

  /** "2-8-0_2--1" → rooms. Same format as the engine's encodeRooms. */
  static decode(value: string): RoomGuests[] | null {
    if (typeof value !== "string" || value.length > 200) return null;
    const rooms: RoomGuests[] = [];
    for (const part of value.split("_")) {
      const m = /^(\d{1,2})-((?:\d{1,2}(?:\.\d{1,2})*)?)-(\d{1,2})$/.exec(part);
      if (!m) return null;
      const ages = m[2] ? m[2].split(".").map(Number) : [];
      rooms.push({ adults: Number(m[1]), children: ages.length, childAges: ages, infants: Number(m[3]) });
    }
    return rooms.length ? rooms : null;
  }

  static fits(capacity: { maxOccupancy: number; maxAdults: number }, group: RoomGuests): boolean {
    return Occupancy.occupants(group) <= capacity.maxOccupancy && group.adults <= capacity.maxAdults;
  }

  /** Biggest group into the biggest room; null when one doesn't fit or the counts differ. */
  static assign<T extends { maxOccupancy: number; maxAdults: number }>(groups: RoomGuests[], units: T[]): { group: RoomGuests; unit: T }[] | null {
    if (groups.length !== units.length) return null;
    const g = groups.map((group, i) => ({ group, i })).sort((a, b) => Occupancy.occupants(b.group) - Occupancy.occupants(a.group));
    const u = [...units].sort((a, b) => b.maxOccupancy - a.maxOccupancy);
    const pairs = g.map((entry, k) => ({ group: entry.group, unit: u[k]!, order: entry.i }));
    if (pairs.some((p) => !Occupancy.fits(p.unit, p.group))) return null;
    return pairs.sort((a, b) => a.order - b.order).map(({ group, unit }) => ({ group, unit }));
  }

  /** "1 room · 2 adults" */
  static summary(rooms: RoomGuests[], withRooms = true): string {
    const t = rooms.reduce((s, r) => ({ a: s.a + r.adults, c: s.c + r.children, i: s.i + r.infants }), { a: 0, c: 0, i: 0 });
    const p = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const parts = [p(t.a, "adult", "adults")];
    if (t.c) parts.push(p(t.c, "child", "children"));
    if (t.i) parts.push(p(t.i, "infant", "infants"));
    if (withRooms) parts.unshift(p(rooms.length, "room", "rooms"));
    return parts.join(" · ");
  }
}
