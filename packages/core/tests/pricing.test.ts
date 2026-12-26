import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  MarginBelowFloorError,
  PricingLineItemSchema,
  StaleRateError,
  UnsupportedCurrencyError,
  UnverifiedQuoteError,
  calculateQuotePricing,
  canAutoSendQuote,
  priceCatalogPackage,
  type PricingLineItem,
} from "../src/pricing/engine.js";

const NOW = new Date("2026-12-26T08:00:00.000Z");
const FUTURE = new Date("2027-01-15T08:00:00.000Z");
const LATER_FUTURE = new Date("2027-02-01T08:00:00.000Z");
const PAST = new Date("2026-12-25T08:00:00.000Z");

function makeItem(overrides: Partial<PricingLineItem> = {}): PricingLineItem {
  return {
    label: "Standard Resort Stay",
    sourceType: "rate_card",
    sourceId: "rate-1",
    netCostInr: 10_000,
    quantity: 1,
    multiplier: 1,
    unit: "per_trip",
    taxIncluded: false,
    verificationStatus: "verified",
    validUntil: FUTURE,
    ...overrides,
  };
}

describe("calculateQuotePricing", () => {
  it("computes exact INR totals under tour_operator_5_gross", () => {
    const result = calculateQuotePricing(
      {
        items: [makeItem()],
        paxCount: 2,
        targetMarginPct: 20,
        minMarginPct: 15,
        gstMode: "tour_operator_5_gross",
        depositPct: 30,
      },
      NOW
    );

    expect(result).toEqual({
      netTotalInr: 10_000,
      subtotalSellInr: 12_500,
      profitInr: 2_500,
      marginPct: 20,
      taxInr: 625,
      sellTotalInr: 13_125,
      perPersonSellInr: 6_563,
      depositRequiredInr: 3_938,
      expiresAt: FUTURE,
    });
  });

  it("computes exact INR totals under service_fee_18_margin", () => {
    const result = calculateQuotePricing(
      {
        items: [makeItem()],
        paxCount: 2,
        targetMarginPct: 20,
        minMarginPct: 15,
        gstMode: "service_fee_18_margin",
        depositPct: 30,
      },
      NOW
    );

    expect(result).toEqual({
      netTotalInr: 10_000,
      subtotalSellInr: 12_500,
      profitInr: 2_500,
      marginPct: 20,
      taxInr: 450,
      sellTotalInr: 12_950,
      perPersonSellInr: 6_475,
      depositRequiredInr: 3_885,
      expiresAt: FUTURE,
    });
  });

  it("scales multi-unit occupancy line items and uses earliest validUntil as expiresAt", () => {
    const items: PricingLineItem[] = [
      makeItem({
        label: "Deluxe Room",
        sourceId: "hotel-1",
        netCostInr: 2_000,
        quantity: 2,
        multiplier: 3,
        unit: "per_room_night",
        validUntil: LATER_FUTURE,
      }),
      makeItem({
        label: "Private Innova",
        sourceId: "cab-1",
        netCostInr: 2_500,
        quantity: 1,
        multiplier: 4,
        unit: "per_vehicle_day",
        validUntil: FUTURE,
      }),
      makeItem({
        label: "Child no-bed",
        sourceId: "child-1",
        netCostInr: 1_500,
        quantity: 1,
        multiplier: 1,
        unit: "per_child_no_bed",
        validUntil: LATER_FUTURE,
      }),
    ];

    const result = calculateQuotePricing(
      {
        items,
        paxCount: 5,
        targetMarginPct: 20,
        minMarginPct: 15,
        gstMode: "tour_operator_5_gross",
        depositPct: 25,
      },
      NOW
    );

    expect(result.netTotalInr).toBe(23_500);
    expect(result.subtotalSellInr).toBe(29_375);
    expect(result.profitInr).toBe(5_875);
    expect(result.marginPct).toBe(20);
    expect(result.taxInr).toBe(1_469);
    expect(result.sellTotalInr).toBe(30_844);
    expect(result.perPersonSellInr).toBe(6_169);
    expect(result.depositRequiredInr).toBe(7_711);
    expect(result.expiresAt.getTime()).toBe(FUTURE.getTime());
    expect(result.expiresAt).not.toBe(FUTURE);
  });

  it("treats taxIncluded=true as exact vendor outflow without lowering net or inflating profit", () => {
    for (const gstMode of [
      "tour_operator_5_gross",
      "service_fee_18_margin",
    ] as const) {
      const exclusive = calculateQuotePricing(
        {
          items: [makeItem({ taxIncluded: false })],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode,
          depositPct: 30,
        },
        NOW
      );
      const inclusive = calculateQuotePricing(
        {
          items: [makeItem({ taxIncluded: true })],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode,
          depositPct: 30,
        },
        NOW
      );

      expect(inclusive).toEqual(exclusive);
    }
  });

  it("avoids floating-point drift on margin division, deposit ceilings, and decimal multipliers", () => {
    // IEEE 754: Math.ceil(1000 * (14 / 100)) === 141, exact math must give 140.
    const exactDeposit = calculateQuotePricing(
      {
        items: [makeItem({ netCostInr: 1_000 })],
        paxCount: 1,
        targetMarginPct: 0,
        minMarginPct: 0,
        gstMode: "service_fee_18_margin",
        depositPct: 14,
      },
      NOW
    );
    expect(exactDeposit.sellTotalInr).toBe(1_000);
    expect(exactDeposit.depositRequiredInr).toBe(140);

    // IEEE 754: 1 - 43 / 100 === 0.5700000000000001.
    const exactMargin = calculateQuotePricing(
      {
        items: [makeItem({ netCostInr: 5_700 })],
        paxCount: 2,
        targetMarginPct: 43,
        minMarginPct: 15,
        gstMode: "tour_operator_5_gross",
        depositPct: 100,
      },
      NOW
    );
    expect(exactMargin.subtotalSellInr).toBe(10_000);
    expect(exactMargin.profitInr).toBe(4_300);
    expect(exactMargin.marginPct).toBe(43);
    expect(exactMargin.depositRequiredInr).toBe(exactMargin.sellTotalInr);

    // Non-exact ceil rounding with 2-decimal marginPct.
    const roundedUp = calculateQuotePricing(
      {
        items: [makeItem({ netCostInr: 1_000 })],
        paxCount: 1,
        targetMarginPct: 15,
        minMarginPct: 15,
        gstMode: "tour_operator_5_gross",
        depositPct: 0,
      },
      NOW
    );
    expect(roundedUp.subtotalSellInr).toBe(1_177);
    expect(roundedUp.profitInr).toBe(177);
    expect(roundedUp.marginPct).toBe(15.04);
    expect(roundedUp.depositRequiredInr).toBe(0);

    // Decimal multiplier rounded cleanly with BigInt math.
    const decimalMultiplier = calculateQuotePricing(
      {
        items: [makeItem({ netCostInr: 1_005, quantity: 1, multiplier: 1.1 })],
        paxCount: 1,
        targetMarginPct: 0,
        minMarginPct: 0,
        gstMode: "service_fee_18_margin",
        depositPct: 0,
      },
      NOW
    );
    expect(decimalMultiplier.netTotalInr).toBe(1_106);
  });

  it("enforces post-rounding targetMarginPct floor check (defense in depth)", () => {
    // 1_000_000 / (1 - 0.15004) = 1_176_525.95... -> ceil 1_176_526
    // profit = 176_526 -> 176_526 / 1_176_526 * 100 = 15.004003... -> rounded 15.00 < 15.004
    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem({ netCostInr: 1_000_000 })],
          paxCount: 2,
          targetMarginPct: 15.004,
          minMarginPct: 15.004,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(MarginBelowFloorError);
  });

  it("handles zero total net cost safely without producing NaN", () => {
    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem({ netCostInr: 0 })],
          paxCount: 1,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(MarginBelowFloorError);

    const zeroQuote = calculateQuotePricing(
      {
        items: [makeItem({ netCostInr: 0 })],
        paxCount: 2,
        targetMarginPct: 0,
        minMarginPct: 0,
        gstMode: "tour_operator_5_gross",
        depositPct: 30,
      },
      NOW
    );
    expect(zeroQuote).toEqual({
      netTotalInr: 0,
      subtotalSellInr: 0,
      profitInr: 0,
      marginPct: 0,
      taxInr: 0,
      sellTotalInr: 0,
      perPersonSellInr: 0,
      depositRequiredInr: 0,
      expiresAt: FUTURE,
    });
  });

  it("throws StaleRateError when validUntil <= now", () => {
    for (const validUntil of [PAST, NOW]) {
      expect(() =>
        calculateQuotePricing(
          {
            items: [makeItem({ validUntil })],
            paxCount: 2,
            targetMarginPct: 20,
            minMarginPct: 15,
            gstMode: "tour_operator_5_gross",
            depositPct: 30,
          },
          NOW
        )
      ).toThrow(StaleRateError);
    }
  });

  it("throws UnverifiedQuoteError when verificationStatus is not verified", () => {
    for (const verificationStatus of [
      "needs_owner_confirm",
      "rejected",
    ] as const) {
      expect(() =>
        calculateQuotePricing(
          {
            items: [
              makeItem({
                sourceType: "supplier_quote",
                sourceId: "sq-99",
                verificationStatus,
              }),
            ],
            paxCount: 2,
            targetMarginPct: 20,
            minMarginPct: 15,
            gstMode: "tour_operator_5_gross",
            depositPct: 30,
          },
          NOW
        )
      ).toThrow(UnverifiedQuoteError);
    }
  });

  it("throws MarginBelowFloorError when targetMarginPct < minMarginPct", () => {
    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem()],
          paxCount: 2,
          targetMarginPct: 12,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(MarginBelowFloorError);
  });

  it("throws UnsupportedCurrencyError for non-INR currencies", () => {
    for (const currency of ["USD", "EUR", "inr"]) {
      expect(() =>
        calculateQuotePricing(
          {
            items: [makeItem({ currency })],
            paxCount: 2,
            targetMarginPct: 20,
            minMarginPct: 15,
            gstMode: "tour_operator_5_gross",
            depositPct: 30,
          },
          NOW
        )
      ).toThrow(UnsupportedCurrencyError);
    }
  });

  it("checks domain errors in deterministic order: currency, stale, unverified, floor", () => {
    expect(() =>
      calculateQuotePricing(
        {
          items: [
            makeItem({
              currency: "USD",
              validUntil: PAST,
              verificationStatus: "needs_owner_confirm",
            }),
          ],
          paxCount: 2,
          targetMarginPct: 10,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(UnsupportedCurrencyError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [
            makeItem({
              validUntil: PAST,
              verificationStatus: "needs_owner_confirm",
            }),
          ],
          paxCount: 2,
          targetMarginPct: 10,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(StaleRateError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem({ verificationStatus: "needs_owner_confirm" })],
          paxCount: 2,
          targetMarginPct: 10,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(UnverifiedQuoteError);
  });

  it("rejects empty items and invalid numeric bounds with ZodError", () => {
    expect(() =>
      calculateQuotePricing(
        {
          items: [],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(ZodError);

    for (const paxCount of [0, -2, 1.5]) {
      expect(() =>
        calculateQuotePricing(
          {
            items: [makeItem()],
            paxCount,
            targetMarginPct: 20,
            minMarginPct: 15,
            gstMode: "tour_operator_5_gross",
            depositPct: 30,
          },
          NOW
        )
      ).toThrow(ZodError);
    }

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem({ netCostInr: -1 })],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(ZodError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem({ netCostInr: 100.5 })],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(ZodError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem({ quantity: 0 })],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(ZodError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem({ multiplier: -1 })],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(ZodError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem()],
          paxCount: 2,
          targetMarginPct: 100,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(ZodError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem()],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 100,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        NOW
      )
    ).toThrow(ZodError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem()],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 101,
        },
        NOW
      )
    ).toThrow(ZodError);

    expect(() =>
      PricingLineItemSchema.parse(makeItem({ validUntil: new Date("invalid") }))
    ).toThrow(ZodError);

    expect(() =>
      calculateQuotePricing(
        {
          items: [makeItem()],
          paxCount: 2,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
        },
        new Date("invalid")
      )
    ).toThrow(RangeError);
  });
});

describe("priceCatalogPackage", () => {
  it("adds extra adults and children without bed accurately", () => {
    const result = priceCatalogPackage(
      {
        basePax: 2,
        paxCount: 4,
        extraAdultCount: 1,
        childNoBedCount: 1,
        baseNetCostInr: 12_000,
        extraAdultNetInr: 3_500,
        childNoBedNetInr: 1_500,
        taxIncluded: false,
        targetMarginPct: 20,
        minMarginPct: 15,
        gstMode: "tour_operator_5_gross",
        depositPct: 30,
        validUntil: FUTURE,
      },
      NOW
    );

    // 12000 + 3500 + 1500 = 17000
    expect(result).toEqual({
      netTotalInr: 17_000,
      subtotalSellInr: 21_250,
      profitInr: 4_250,
      marginPct: 20,
      taxInr: 1_063,
      sellTotalInr: 22_313,
      perPersonSellInr: 5_579,
      depositRequiredInr: 6_694,
      expiresAt: FUTURE,
    });
  });

  it("handles zero extra adults and children and preserves taxIncluded semantics", () => {
    const base = {
      basePax: 2,
      paxCount: 2,
      extraAdultCount: 0,
      childNoBedCount: 0,
      baseNetCostInr: 10_000,
      extraAdultNetInr: 3_000,
      childNoBedNetInr: 1_000,
      targetMarginPct: 20,
      minMarginPct: 15,
      gstMode: "tour_operator_5_gross" as const,
      depositPct: 30,
      validUntil: FUTURE,
    };

    const exclusive = priceCatalogPackage({ ...base, taxIncluded: false }, NOW);
    const inclusive = priceCatalogPackage({ ...base, taxIncluded: true }, NOW);

    expect(exclusive.netTotalInr).toBe(10_000);
    expect(inclusive).toEqual(exclusive);
  });

  it("rejects paxCount < 1 and enforces staleness and margin floor", () => {
    for (const paxCount of [0, -1]) {
      expect(() =>
        priceCatalogPackage(
          {
            basePax: 2,
            paxCount,
            extraAdultCount: 0,
            childNoBedCount: 0,
            baseNetCostInr: 10_000,
            extraAdultNetInr: 0,
            childNoBedNetInr: 0,
            taxIncluded: false,
            targetMarginPct: 20,
            minMarginPct: 15,
            gstMode: "tour_operator_5_gross",
            depositPct: 30,
            validUntil: FUTURE,
          },
          NOW
        )
      ).toThrow(ZodError);
    }

    expect(() =>
      priceCatalogPackage(
        {
          basePax: 2,
          paxCount: 2,
          extraAdultCount: 0,
          childNoBedCount: 0,
          baseNetCostInr: 10_000,
          extraAdultNetInr: 0,
          childNoBedNetInr: 0,
          taxIncluded: false,
          targetMarginPct: 20,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
          validUntil: PAST,
        },
        NOW
      )
    ).toThrow(StaleRateError);

    expect(() =>
      priceCatalogPackage(
        {
          basePax: 2,
          paxCount: 2,
          extraAdultCount: 0,
          childNoBedCount: 0,
          baseNetCostInr: 10_000,
          extraAdultNetInr: 0,
          childNoBedNetInr: 0,
          taxIncluded: false,
          targetMarginPct: 10,
          minMarginPct: 15,
          gstMode: "tour_operator_5_gross",
          depositPct: 30,
          validUntil: FUTURE,
        },
        NOW
      )
    ).toThrow(MarginBelowFloorError);
  });
});

describe("canAutoSendQuote", () => {
  it("returns true for fresh catalog quote meeting minimum margin", () => {
    expect(
      canAutoSendQuote({
        origin: "catalog",
        marginPct: 15,
        minMarginPct: 15,
        expiresAt: FUTURE,
        now: NOW,
      })
    ).toBe(true);
  });

  it("returns false for custom quotes regardless of margin", () => {
    expect(
      canAutoSendQuote({
        origin: "custom",
        marginPct: 30,
        minMarginPct: 15,
        expiresAt: FUTURE,
        now: NOW,
      })
    ).toBe(false);
  });

  it("returns false for expired quotes or quotes expiring exactly now", () => {
    expect(
      canAutoSendQuote({
        origin: "catalog",
        marginPct: 20,
        minMarginPct: 15,
        expiresAt: PAST,
        now: NOW,
      })
    ).toBe(false);

    expect(
      canAutoSendQuote({
        origin: "catalog",
        marginPct: 20,
        minMarginPct: 15,
        expiresAt: NOW,
        now: NOW,
      })
    ).toBe(false);
  });

  it("returns false when marginPct is below minMarginPct or values are invalid", () => {
    expect(
      canAutoSendQuote({
        origin: "catalog",
        marginPct: 14.99,
        minMarginPct: 15,
        expiresAt: FUTURE,
        now: NOW,
      })
    ).toBe(false);

    expect(
      canAutoSendQuote({
        origin: "catalog",
        marginPct: Number.NaN,
        minMarginPct: 15,
        expiresAt: FUTURE,
        now: NOW,
      })
    ).toBe(false);

    expect(
      canAutoSendQuote({
        origin: "catalog",
        marginPct: 20,
        minMarginPct: 15,
        expiresAt: new Date("invalid"),
        now: NOW,
      })
    ).toBe(false);
  });
});
