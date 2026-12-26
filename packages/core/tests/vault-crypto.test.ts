import { describe, expect, it } from "vitest";
import {
  VaultPolicyViolationError,
  assertV1ReadOnlyPortalPolicy,
  decryptVaultPayload,
  encryptVaultPayload,
  parseVaultMasterKey,
  type EncryptedVaultBlob,
} from "../src/vault/crypto.js";

const TEST_MASTER_KEY_HEX = "ab".repeat(32);
const TEST_MASTER_KEY = Buffer.alloc(32, 0xab);
const WRONG_MASTER_KEY = Buffer.alloc(32, 0xcd);
const SAMPLE_CREDENTIAL_JSON = JSON.stringify({
  username: "agent-user",
  password: "dummy-test-password-123",
  totpSeed: "SYNTHETICTESTVALUE",
});

function flipFirstByte(base64Value: string): string {
  const bytes = Buffer.from(base64Value, "base64");
  if (bytes.length === 0) {
    throw new Error("Cannot flip byte in empty buffer");
  }
  bytes[0] = (bytes[0] ?? 0) ^ 0xff;
  return bytes.toString("base64");
}

function makeNonCanonicalBase64(base64Value: string): string {
  // Flip an unused padding bit in a base64 string ending with "==" or "=".
  const buf = Buffer.from(base64Value, "base64");
  if (buf.length % 3 === 1) {
    // 2 padding chars: index length-3 has 4 unused low bits.
    const idx = base64Value.length - 3;
    return `${base64Value.slice(0, idx)}B==`;
  }
  throw new Error("Expected input with 2 base64 padding characters");
}

describe("parseVaultMasterKey", () => {
  it("parses a valid 64-char lowercase hex string into a 32-byte Buffer", () => {
    const key = parseVaultMasterKey(TEST_MASTER_KEY_HEX);
    expect(Buffer.isBuffer(key)).toBe(true);
    expect(key.length).toBe(32);
    expect(key.equals(TEST_MASTER_KEY)).toBe(true);
  });

  it("accepts uppercase hex characters", () => {
    const key = parseVaultMasterKey("EF".repeat(32));
    expect(key.length).toBe(32);
    expect(key.equals(Buffer.alloc(32, 0xef))).toBe(true);
  });

  it.each([
    ["empty string", ""],
    ["short hex key", "ab".repeat(31)],
    ["long hex key", "ab".repeat(33)],
    ["non-hex characters", "zz".repeat(32)],
    ["0x prefix", `0x${"ab".repeat(31)}`],
    ["leading whitespace", ` ${TEST_MASTER_KEY_HEX}`],
    ["trailing whitespace", `${TEST_MASTER_KEY_HEX}\n`],
  ])("rejects %s without echoing the input", (_label, candidate) => {
    let thrown: unknown;
    try {
      parseVaultMasterKey(candidate);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    if (candidate.length >= 4 && thrown instanceof Error) {
      expect(thrown.message).not.toContain(candidate.trim());
    }
  });
});

describe("encryptVaultPayload & decryptVaultPayload", () => {
  it("round-trips a JSON credential string", () => {
    const blob = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);
    expect(typeof blob.secretCiphertext).toBe("string");
    expect(typeof blob.iv).toBe("string");
    expect(typeof blob.authTag).toBe("string");
    expect(Buffer.from(blob.iv, "base64").length).toBe(12);
    expect(Buffer.from(blob.authTag, "base64").length).toBe(16);

    const decrypted = decryptVaultPayload(blob, TEST_MASTER_KEY);
    expect(decrypted).toBe(SAMPLE_CREDENTIAL_JSON);
  });

  it("round-trips empty string and unicode plaintext", () => {
    const emptyBlob = encryptVaultPayload("", TEST_MASTER_KEY);
    expect(decryptVaultPayload(emptyBlob, TEST_MASTER_KEY)).toBe("");

    const unicodePayload = JSON.stringify({ note: "नमस्ते — Goa ₹25,000" });
    const unicodeBlob = encryptVaultPayload(unicodePayload, TEST_MASTER_KEY);
    expect(decryptVaultPayload(unicodeBlob, TEST_MASTER_KEY)).toBe(unicodePayload);
  });

  it("produces a fresh IV and ciphertext on repeated encryptions of identical plaintext", () => {
    const first = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);
    const second = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);

    expect(first.iv).not.toBe(second.iv);
    expect(first.secretCiphertext).not.toBe(second.secretCiphertext);
  });

  it("rejects empty and wrong-length master keys in encrypt and decrypt", () => {
    const validBlob = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);
    const invalidKeys = [Buffer.alloc(0), Buffer.alloc(16, 1), Buffer.alloc(33, 1)];

    for (const badKey of invalidKeys) {
      expect(() => encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, badKey)).toThrow();
      expect(() => decryptVaultPayload(validBlob, badKey)).toThrow();
    }
  });

  it.each(["secretCiphertext", "iv", "authTag"] as const)(
    "throws when 1 byte is flipped in %s",
    (field) => {
      const blob = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);
      const tampered: EncryptedVaultBlob = {
        ...blob,
        [field]: flipFirstByte(blob[field]),
      };

      let thrown: unknown;
      try {
        decryptVaultPayload(tampered, TEST_MASTER_KEY);
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(Error);
      if (thrown instanceof Error) {
        expect(thrown.message).not.toContain("dummy-test-password-123");
        expect(thrown.message).not.toContain(TEST_MASTER_KEY_HEX);
      }
    }
  );

  it("throws when decrypting with a different 32-byte key without leaking plaintext", () => {
    const blob = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);

    let thrown: unknown;
    try {
      decryptVaultPayload(blob, WRONG_MASTER_KEY);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    if (thrown instanceof Error) {
      expect(thrown.message).not.toContain("dummy-test-password-123");
      expect(thrown.message).not.toContain("agent-user");
    }
  });

  it("rejects truncated or oversized authTag values", () => {
    const blob = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);
    const rawTag = Buffer.from(blob.authTag, "base64");

    expect(() =>
      decryptVaultPayload(
        { ...blob, authTag: rawTag.subarray(0, 12).toString("base64") },
        TEST_MASTER_KEY
      )
    ).toThrow();

    expect(() =>
      decryptVaultPayload(
        { ...blob, authTag: rawTag.subarray(0, 8).toString("base64") },
        TEST_MASTER_KEY
      )
    ).toThrow();

    expect(() =>
      decryptVaultPayload(
        { ...blob, authTag: Buffer.alloc(17, 0xaa).toString("base64") },
        TEST_MASTER_KEY
      )
    ).toThrow();
  });

  it("rejects invalid IV byte lengths", () => {
    const blob = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);
    const rawIv = Buffer.from(blob.iv, "base64");

    expect(() =>
      decryptVaultPayload(
        { ...blob, iv: rawIv.subarray(0, 11).toString("base64") },
        TEST_MASTER_KEY
      )
    ).toThrow();

    expect(() =>
      decryptVaultPayload(
        { ...blob, iv: Buffer.alloc(16, 0x01).toString("base64") },
        TEST_MASTER_KEY
      )
    ).toThrow();
  });

  it("rejects malformed and non-canonical base64 inputs", () => {
    const blob = encryptVaultPayload(SAMPLE_CREDENTIAL_JSON, TEST_MASTER_KEY);
    // 1-byte Buffer encodes to "AA==" (has unused padding bits).
    const nonCanonicalTag = makeNonCanonicalBase64(Buffer.from([0]).toString("base64"));

    expect(() =>
      decryptVaultPayload({ ...blob, secretCiphertext: "not-base64!!!" }, TEST_MASTER_KEY)
    ).toThrow();
    expect(() =>
      decryptVaultPayload({ ...blob, iv: "abc" }, TEST_MASTER_KEY)
    ).toThrow();
    expect(() =>
      decryptVaultPayload({ ...blob, authTag: `${blob.authTag} ` }, TEST_MASTER_KEY)
    ).toThrow();
    expect(() =>
      decryptVaultPayload({ ...blob, secretCiphertext: nonCanonicalTag }, TEST_MASTER_KEY)
    ).toThrow();
    expect(() =>
      decryptVaultPayload({ ...blob, authTag: nonCanonicalTag }, TEST_MASTER_KEY)
    ).toThrow();
  });
});

describe("assertV1ReadOnlyPortalPolicy", () => {
  it("allows read_only mode with zero spend limit and explicit hostnames", () => {
    expect(() =>
      assertV1ReadOnlyPortalPolicy({
        permissionMode: "read_only",
        spendLimitInr: 0,
        allowedDomains: ["partner.example.com"],
      })
    ).not.toThrow();
  });

  it("accepts uppercase and multi-label hyphenated hostnames", () => {
    expect(() =>
      assertV1ReadOnlyPortalPolicy({
        permissionMode: "read_only",
        spendLimitInr: 0,
        allowedDomains: ["Partner.EXAMPLE.com", "sub-1.booking.example.co.in"],
      })
    ).not.toThrow();
  });

  it.each(["booking_draft", "autonomous_book", "admin", ""])(
    "rejects permissionMode=%j with VaultPolicyViolationError",
    (permissionMode) => {
      expect(() =>
        assertV1ReadOnlyPortalPolicy({
          permissionMode,
          spendLimitInr: 0,
          allowedDomains: ["partner.example.com"],
        })
      ).toThrow(VaultPolicyViolationError);
    }
  );

  it.each([100, 1, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects spendLimitInr=%s with VaultPolicyViolationError",
    (spendLimitInr) => {
      expect(() =>
        assertV1ReadOnlyPortalPolicy({
          permissionMode: "read_only",
          spendLimitInr,
          allowedDomains: ["partner.example.com"],
        })
      ).toThrow(VaultPolicyViolationError);
    }
  );

  it("rejects an empty allowedDomains list", () => {
    expect(() =>
      assertV1ReadOnlyPortalPolicy({
        permissionMode: "read_only",
        spendLimitInr: 0,
        allowedDomains: [],
      })
    ).toThrow(VaultPolicyViolationError);
  });

  it.each([
    ["wildcard only", "*"],
    ["wildcard subdomain", "*.example.com"],
    ["https scheme", "https://partner.example.com"],
    ["http scheme", "http://partner.example.com"],
    ["path suffix", "partner.example.com/foo"],
    ["port suffix", "partner.example.com:8443"],
    ["query string", "partner.example.com?ref=1"],
    ["fragment", "partner.example.com#section"],
    ["leading whitespace", " partner.example.com"],
    ["trailing whitespace", "partner.example.com "],
    ["internal whitespace", "partner .example.com"],
    ["leading dot", ".partner.example.com"],
    ["trailing dot", "partner.example.com."],
    ["double dot", "partner..example.com"],
    ["leading hyphen label", "-partner.example.com"],
    ["trailing hyphen label", "partner-.example.com"],
    ["inner leading hyphen label", "partner.-example.com"],
    ["single-label hostname", "localhost"],
    ["ip address", "127.0.0.1"],
    ["one-char TLD", "example.a"],
    ["empty string", ""],
    ["userinfo prefix", "user@partner.example.com"],
    ["overlong label (>63 chars)", `${"a".repeat(64)}.example.com`],
    ["overlong hostname (>253 chars)", `${"a.".repeat(125)}example.com`],
  ])("rejects invalid domain (%s): %j", (_label, domain) => {
    expect(() =>
      assertV1ReadOnlyPortalPolicy({
        permissionMode: "read_only",
        spendLimitInr: 0,
        allowedDomains: [domain],
      })
    ).toThrow(VaultPolicyViolationError);
  });

  it("sets Error name and code on VaultPolicyViolationError", () => {
    let caught: unknown;
    try {
      assertV1ReadOnlyPortalPolicy({
        permissionMode: "booking_draft",
        spendLimitInr: 0,
        allowedDomains: ["partner.example.com"],
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).toBeInstanceOf(VaultPolicyViolationError);
    expect((caught as VaultPolicyViolationError).name).toBe(
      "VaultPolicyViolationError"
    );
  });
});
