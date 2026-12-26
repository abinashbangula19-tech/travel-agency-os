import { describe, expect, it } from "vitest";
import { parseCoreEnv } from "../src/env.js";

const VALID_BASE = {
  DATABASE_URL: "postgresql://user:pass@localhost:6543/postgres",
  DATABASE_DIRECT_URL: "postgresql://user:pass@localhost:5432/postgres",
  N8N_WEBHOOK_SECRET: "a".repeat(32),
  VAULT_ENCRYPTION_KEY: "0123456789abcdef".repeat(4),
};

describe("parseCoreEnv", () => {
  it("parses valid env and applies spec defaults", () => {
    const env = parseCoreEnv(VALID_BASE);
    expect(env.GST_MODE).toBe("tour_operator_5_gross");
    expect(env.MIN_MARGIN_PCT).toBe(15);
    expect(env.DEFAULT_DEPOSIT_PCT).toBe(30);
  });

  it("accepts explicit overrides", () => {
    const env = parseCoreEnv({
      ...VALID_BASE,
      GST_MODE: "service_fee_18_margin",
      MIN_MARGIN_PCT: "12",
      DEFAULT_DEPOSIT_PCT: "40",
    });
    expect(env.GST_MODE).toBe("service_fee_18_margin");
    expect(env.MIN_MARGIN_PCT).toBe(12);
    expect(env.DEFAULT_DEPOSIT_PCT).toBe(40);
  });

  it("rejects missing DATABASE_DIRECT_URL", () => {
    const { DATABASE_DIRECT_URL: _, ...rest } = VALID_BASE;
    expect(() => parseCoreEnv(rest)).toThrow(/DATABASE_DIRECT_URL/);
  });

  it("rejects N8N_WEBHOOK_SECRET shorter than 32 chars", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, N8N_WEBHOOK_SECRET: "short" })
    ).toThrow(/N8N_WEBHOOK_SECRET/);
  });

  it("rejects VAULT_ENCRYPTION_KEY that is not 64 hex chars", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, VAULT_ENCRYPTION_KEY: "not-hex" })
    ).toThrow(/VAULT_ENCRYPTION_KEY/);
  });

  it("rejects invalid GST_MODE", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, GST_MODE: "invalid_mode" })
    ).toThrow(/GST_MODE/);
  });

  it("rejects invalid DATABASE_URL", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, DATABASE_URL: "not-a-url" })
    ).toThrow(/DATABASE_URL/);
  });

  it("rejects MIN_MARGIN_PCT outside (0, 95)", () => {
    expect(() => parseCoreEnv({ ...VALID_BASE, MIN_MARGIN_PCT: "0" })).toThrow(
      /MIN_MARGIN_PCT/
    );
    expect(() => parseCoreEnv({ ...VALID_BASE, MIN_MARGIN_PCT: "95" })).toThrow(
      /MIN_MARGIN_PCT/
    );
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, MIN_MARGIN_PCT: "abc" })
    ).toThrow(/MIN_MARGIN_PCT/);
  });

  it("rejects DEFAULT_DEPOSIT_PCT outside [1, 100]", () => {
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, DEFAULT_DEPOSIT_PCT: "0" })
    ).toThrow(/DEFAULT_DEPOSIT_PCT/);
    expect(() =>
      parseCoreEnv({ ...VALID_BASE, DEFAULT_DEPOSIT_PCT: "101" })
    ).toThrow(/DEFAULT_DEPOSIT_PCT/);
  });

  it("does not echo secret values in validation errors", () => {
    const shortSecret = "too-short-secret-value";
    const badVaultKey = "bad-vault-key-value";

    let caughtMessage = "";
    try {
      parseCoreEnv({
        ...VALID_BASE,
        N8N_WEBHOOK_SECRET: shortSecret,
        VAULT_ENCRYPTION_KEY: badVaultKey,
      });
    } catch (error) {
      caughtMessage = error instanceof Error ? error.message : String(error);
    }

    expect(caughtMessage).toMatch(/N8N_WEBHOOK_SECRET/);
    expect(caughtMessage).toMatch(/VAULT_ENCRYPTION_KEY/);
    expect(caughtMessage).not.toContain(shortSecret);
    expect(caughtMessage).not.toContain(badVaultKey);
  });
});
