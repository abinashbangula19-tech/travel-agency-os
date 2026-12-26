import { z } from "zod";

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export const GstModeSchema = z.enum([
  "tour_operator_5_gross",
  "service_fee_18_margin",
]);

export type GstMode = z.infer<typeof GstModeSchema>;

export const RateUnitSchema = z.enum([
  "per_room_night",
  "per_vehicle_day",
  "per_day",
  "per_trip",
  "per_person",
  "per_child_with_bed",
  "per_child_no_bed",
]);

export const PricingLineItemSchema = z.object({
  label: z.string().min(1),
  sourceType: z.enum(["rate_card", "supplier_quote"]),
  sourceId: z.string().min(1),
  netCostInr: z.number().int().nonnegative().safe(),
  quantity: z.number().finite().positive(),
  multiplier: z.number().finite().positive(),
  unit: RateUnitSchema,
  taxIncluded: z.boolean(),
  verificationStatus: z.enum(["verified", "needs_owner_confirm", "rejected"]),
  validUntil: z.date(),
  // Intentionally allow any non-empty currency string here so calculateQuotePricing
  // rejects non-INR values with UnsupportedCurrencyError instead of a generic ZodError.
  currency: z.string().min(1).optional(),
});

export type PricingLineItem = z.infer<typeof PricingLineItemSchema>;

const CalculateQuotePricingSchema = z.object({
  items: z.array(PricingLineItemSchema).min(1),
  paxCount: z.number().int().min(1).safe(),
  targetMarginPct: z.number().finite().min(0).lt(100),
  minMarginPct: z.number().finite().min(0).lt(100),
  gstMode: GstModeSchema,
  depositPct: z.number().finite().min(0).max(100),
});

export type CalculateQuotePricingInput = z.infer<
  typeof CalculateQuotePricingSchema
>;

const PriceCatalogPackageSchema = z.object({
  basePax: z.number().int().min(1).safe(),
  paxCount: z.number().int().min(1).safe(),
  extraAdultCount: z.number().int().nonnegative().safe(),
  childNoBedCount: z.number().int().nonnegative().safe(),
  baseNetCostInr: z.number().int().nonnegative().safe(),
  extraAdultNetInr: z.number().int().nonnegative().safe(),
  childNoBedNetInr: z.number().int().nonnegative().safe(),
  taxIncluded: z.boolean(),
  targetMarginPct: z.number().finite().min(0).lt(100),
  minMarginPct: z.number().finite().min(0).lt(100),
  gstMode: GstModeSchema,
  depositPct: z.number().finite().min(0).max(100),
  validUntil: z.date(),
});

export type PriceCatalogPackageInput = z.infer<
  typeof PriceCatalogPackageSchema
>;

export interface QuoteTierResult {
  netTotalInr: number;
  subtotalSellInr: number;
  profitInr: number;
  marginPct: number;
  taxInr: number;
  sellTotalInr: number;
  perPersonSellInr: number;
  depositRequiredInr: number;
  expiresAt: Date;
}

export class UnsupportedCurrencyError extends Error {
  readonly code = "UNSUPPORTED_CURRENCY" as const;
  readonly currency: string;

  constructor(currency: string) {
    super(`Unsupported currency "${currency}" in V1; only INR is supported`);
    this.name = "UnsupportedCurrencyError";
    this.currency = currency;
  }
}

export class StaleRateError extends Error {
  readonly code = "STALE_RATE_ERROR" as const;
  readonly sourceId: string;
  readonly validUntil: Date;

  constructor(sourceId: string, validUntil: Date, now: Date) {
    super(
      `Pricing item "${sourceId}" expired at ${validUntil.toISOString()} (now: ${now.toISOString()})`
    );
    this.name = "StaleRateError";
    this.sourceId = sourceId;
    this.validUntil = validUntil;
  }
}

export class UnverifiedQuoteError extends Error {
  readonly code = "UNVERIFIED_QUOTE_ERROR" as const;
  readonly sourceId: string;
  readonly verificationStatus: string;

  constructor(sourceId: string, verificationStatus: string) {
    super(
      `Pricing item "${sourceId}" has verificationStatus="${verificationStatus}"; must be "verified"`
    );
    this.name = "UnverifiedQuoteError";
    this.sourceId = sourceId;
    this.verificationStatus = verificationStatus;
  }
}

export class MarginBelowFloorError extends Error {
  readonly code = "MARGIN_BELOW_FLOOR" as const;
  readonly marginPct: number;
  readonly minMarginPct: number;

  constructor(marginPct: number, minMarginPct: number) {
    super(
      `Gross margin ${marginPct}% is below minimum floor ${minMarginPct}%`
    );
    this.name = "MarginBelowFloorError";
    this.marginPct = marginPct;
    this.minMarginPct = minMarginPct;
  }
}

function toExactRational(value: number): { num: bigint; den: bigint } {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError("Expected a finite non-negative number");
  }
  const str = value.toString().toLowerCase();
  const parts = str.split("e");
  const mantissa = parts[0] ?? "0";
  const exp = parts[1] !== undefined ? Number(parts[1]) : 0;
  const mantissaParts = mantissa.split(".");
  const intPart = mantissaParts[0] ?? "0";
  const fracPart = mantissaParts[1] ?? "";
  const digits = BigInt(intPart + fracPart);
  const decimalPlaces = fracPart.length - exp;
  if (decimalPlaces >= 0) {
    return { num: digits, den: 10n ** BigInt(decimalPlaces) };
  }
  return { num: digits * 10n ** BigInt(-decimalPlaces), den: 1n };
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError(
      "ceilDiv requires non-negative numerator and positive denominator"
    );
  }
  if (numerator === 0n) {
    return 0n;
  }
  return (numerator + denominator - 1n) / denominator;
}

function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError(
      "roundHalfUpDiv requires non-negative numerator and positive denominator"
    );
  }
  return (numerator * 2n + denominator) / (2n * denominator);
}

function toSafeNumber(value: bigint, label: string): number {
  if (value < 0n || value > MAX_SAFE_BIGINT) {
    throw new RangeError(`${label} exceeds safe non-negative integer bounds`);
  }
  return Number(value);
}

function assertValidNow(now: Date): void {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RangeError("Reference timestamp 'now' must be a valid Date");
  }
}

export function calculateQuotePricing(
  input: CalculateQuotePricingInput,
  now: Date = new Date()
): QuoteTierResult {
  const parsed = CalculateQuotePricingSchema.parse(input);
  assertValidNow(now);

  const nowMs = now.getTime();

  for (const item of parsed.items) {
    const currency = item.currency ?? "INR";
    if (currency !== "INR") {
      throw new UnsupportedCurrencyError(currency);
    }
  }

  for (const item of parsed.items) {
    if (item.validUntil.getTime() <= nowMs) {
      throw new StaleRateError(item.sourceId, item.validUntil, now);
    }
  }

  for (const item of parsed.items) {
    if (item.verificationStatus !== "verified") {
      throw new UnverifiedQuoteError(item.sourceId, item.verificationStatus);
    }
  }

  if (parsed.targetMarginPct < parsed.minMarginPct) {
    throw new MarginBelowFloorError(
      parsed.targetMarginPct,
      parsed.minMarginPct
    );
  }

  let netTotalBig = 0n;
  let earliestValidUntilMs = Infinity;

  for (const item of parsed.items) {
    // taxIncluded=true is intentionally preserved as exact vendor outflow:
    // never back-calculate/strip vendor GST or inflate profit.
    const qty = toExactRational(item.quantity);
    const mult = toExactRational(item.multiplier);
    const lineCostBig = roundHalfUpDiv(
      BigInt(item.netCostInr) * qty.num * mult.num,
      qty.den * mult.den
    );
    netTotalBig += lineCostBig;

    const itemValidUntilMs = item.validUntil.getTime();
    if (itemValidUntilMs < earliestValidUntilMs) {
      earliestValidUntilMs = itemValidUntilMs;
    }
  }

  const netTotalInr = toSafeNumber(netTotalBig, "netTotalInr");

  let subtotalSellBig = 0n;
  let profitBig = 0n;
  let marginPct = 0;

  if (netTotalBig > 0n) {
    const marginRatio = toExactRational(parsed.targetMarginPct);
    const denom = marginRatio.den * 100n;
    const retain = denom - marginRatio.num;
    subtotalSellBig = ceilDiv(netTotalBig * denom, retain);
    profitBig = subtotalSellBig - netTotalBig;
    const marginBps = roundHalfUpDiv(profitBig * 10_000n, subtotalSellBig);
    marginPct = Number(marginBps) / 100;
  }

  if (marginPct < parsed.minMarginPct) {
    throw new MarginBelowFloorError(marginPct, parsed.minMarginPct);
  }

  const taxBig =
    parsed.gstMode === "tour_operator_5_gross"
      ? roundHalfUpDiv(subtotalSellBig * 5n, 100n)
      : roundHalfUpDiv(profitBig * 18n, 100n);

  const sellTotalBig = subtotalSellBig + taxBig;
  const perPersonSellBig = ceilDiv(sellTotalBig, BigInt(parsed.paxCount));
  const depositRatio = toExactRational(parsed.depositPct);
  const depositRequiredBig = ceilDiv(
    sellTotalBig * depositRatio.num,
    depositRatio.den * 100n
  );

  return {
    netTotalInr,
    subtotalSellInr: toSafeNumber(subtotalSellBig, "subtotalSellInr"),
    profitInr: toSafeNumber(profitBig, "profitInr"),
    marginPct,
    taxInr: toSafeNumber(taxBig, "taxInr"),
    sellTotalInr: toSafeNumber(sellTotalBig, "sellTotalInr"),
    perPersonSellInr: toSafeNumber(perPersonSellBig, "perPersonSellInr"),
    depositRequiredInr: toSafeNumber(depositRequiredBig, "depositRequiredInr"),
    expiresAt: new Date(earliestValidUntilMs),
  };
}

export function priceCatalogPackage(
  input: PriceCatalogPackageInput,
  now: Date = new Date()
): QuoteTierResult {
  const parsed = PriceCatalogPackageSchema.parse(input);

  const items: PricingLineItem[] = [
    {
      label: `Catalog base package (${parsed.basePax} pax)`,
      sourceType: "rate_card",
      sourceId: "catalog:base",
      netCostInr: parsed.baseNetCostInr,
      quantity: 1,
      multiplier: 1,
      unit: "per_trip",
      taxIncluded: parsed.taxIncluded,
      verificationStatus: "verified",
      validUntil: parsed.validUntil,
      currency: "INR",
    },
  ];

  if (parsed.extraAdultCount > 0) {
    items.push({
      label: "Extra adult",
      sourceType: "rate_card",
      sourceId: "catalog:extra_adult",
      netCostInr: parsed.extraAdultNetInr,
      quantity: parsed.extraAdultCount,
      multiplier: 1,
      unit: "per_person",
      taxIncluded: parsed.taxIncluded,
      verificationStatus: "verified",
      validUntil: parsed.validUntil,
      currency: "INR",
    });
  }

  if (parsed.childNoBedCount > 0) {
    items.push({
      label: "Child without bed",
      sourceType: "rate_card",
      sourceId: "catalog:child_no_bed",
      netCostInr: parsed.childNoBedNetInr,
      quantity: parsed.childNoBedCount,
      multiplier: 1,
      unit: "per_child_no_bed",
      taxIncluded: parsed.taxIncluded,
      verificationStatus: "verified",
      validUntil: parsed.validUntil,
      currency: "INR",
    });
  }

  return calculateQuotePricing(
    {
      items,
      paxCount: parsed.paxCount,
      targetMarginPct: parsed.targetMarginPct,
      minMarginPct: parsed.minMarginPct,
      gstMode: parsed.gstMode,
      depositPct: parsed.depositPct,
    },
    now
  );
}

export function canAutoSendQuote(args: {
  origin: "catalog" | "custom";
  marginPct: number;
  minMarginPct: number;
  expiresAt: Date;
  now?: Date;
}): boolean {
  const now = args.now ?? new Date();
  if (args.origin !== "catalog") {
    return false;
  }
  if (!Number.isFinite(args.marginPct) || !Number.isFinite(args.minMarginPct)) {
    return false;
  }
  if (
    !(args.expiresAt instanceof Date) ||
    Number.isNaN(args.expiresAt.getTime()) ||
    !(now instanceof Date) ||
    Number.isNaN(now.getTime())
  ) {
    return false;
  }
  if (args.expiresAt.getTime() <= now.getTime()) {
    return false;
  }
  return args.marginPct >= args.minMarginPct;
}
