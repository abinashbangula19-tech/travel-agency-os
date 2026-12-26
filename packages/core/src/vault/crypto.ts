import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const AES_256_GCM = "aes-256-gcm";
const MASTER_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_AUTH_TAG_BYTES = 16;

const MASTER_KEY_HEX_REGEX = /^[0-9a-f]{64}$/i;
const CANONICAL_BASE64_REGEX =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const ALLOWED_DOMAIN_REGEX = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
const MAX_HOSTNAME_LENGTH = 253;
const MAX_DNS_LABEL_LENGTH = 63;

export type EncryptedVaultBlob = {
  secretCiphertext: string;
  iv: string;
  authTag: string;
};

export class VaultPolicyViolationError extends Error {
  readonly code = "VAULT_POLICY_VIOLATION" as const;

  constructor(message: string) {
    super(message);
    this.name = "VaultPolicyViolationError";
  }
}

function assertValidMasterKey(masterKey: Buffer): void {
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== MASTER_KEY_BYTES) {
    throw new Error("Vault master key must be a 32-byte Buffer");
  }
}

function decodeCanonicalBase64(value: string, fieldName: string): Buffer {
  if (typeof value !== "string" || !CANONICAL_BASE64_REGEX.test(value)) {
    throw new Error(`Invalid base64 encoding for vault field "${fieldName}"`);
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value) {
    throw new Error(
      `Non-canonical base64 encoding for vault field "${fieldName}"`
    );
  }
  return decoded;
}

function isValidAllowedDomain(domain: string): boolean {
  if (typeof domain !== "string" || domain.length > MAX_HOSTNAME_LENGTH) {
    return false;
  }
  if (!ALLOWED_DOMAIN_REGEX.test(domain)) {
    return false;
  }
  if (
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.includes("..")
  ) {
    return false;
  }
  for (const label of domain.split(".")) {
    if (
      label.length === 0 ||
      label.length > MAX_DNS_LABEL_LENGTH ||
      label.startsWith("-") ||
      label.endsWith("-")
    ) {
      return false;
    }
  }
  return true;
}

export function parseVaultMasterKey(hexKey: string): Buffer {
  if (typeof hexKey !== "string" || !MASTER_KEY_HEX_REGEX.test(hexKey)) {
    throw new Error(
      "Vault master key must be a 64-character hexadecimal string (32 bytes)"
    );
  }
  const key = Buffer.from(hexKey, "hex");
  if (key.length !== MASTER_KEY_BYTES) {
    throw new Error("Vault master key must decode to exactly 32 bytes");
  }
  return key;
}

export function encryptVaultPayload(
  plaintext: string,
  masterKey: Buffer
): EncryptedVaultBlob {
  assertValidMasterKey(masterKey);
  const iv = randomBytes(GCM_IV_BYTES);
  const cipher = createCipheriv(AES_256_GCM, masterKey, iv, {
    authTagLength: GCM_AUTH_TAG_BYTES,
  });
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    secretCiphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
  };
}

export function decryptVaultPayload(
  blob: EncryptedVaultBlob,
  masterKey: Buffer
): string {
  assertValidMasterKey(masterKey);
  const ciphertext = decodeCanonicalBase64(
    blob.secretCiphertext,
    "secretCiphertext"
  );
  const iv = decodeCanonicalBase64(blob.iv, "iv");
  const authTag = decodeCanonicalBase64(blob.authTag, "authTag");

  if (iv.length !== GCM_IV_BYTES) {
    throw new Error("Vault IV must be exactly 12 bytes");
  }
  if (authTag.length !== GCM_AUTH_TAG_BYTES) {
    throw new Error("Vault authentication tag must be exactly 16 bytes");
  }

  const decipher = createDecipheriv(AES_256_GCM, masterKey, iv, {
    authTagLength: GCM_AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(authTag);

  try {
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return plaintext.toString("utf8");
  } catch {
    throw new Error("Failed to decrypt vault payload: authentication failed");
  }
}

export function assertV1ReadOnlyPortalPolicy(input: {
  permissionMode: string;
  spendLimitInr: number;
  allowedDomains: string[];
}): void {
  if (input.permissionMode !== "read_only") {
    throw new VaultPolicyViolationError(
      'V1 vault policy locks permission_mode to "read_only"'
    );
  }
  if (!Number.isInteger(input.spendLimitInr) || input.spendLimitInr !== 0) {
    throw new VaultPolicyViolationError(
      "V1 vault policy requires spend_limit_inr to be exactly 0"
    );
  }
  if (
    !Array.isArray(input.allowedDomains) ||
    input.allowedDomains.length === 0
  ) {
    throw new VaultPolicyViolationError(
      "V1 vault policy requires at least one explicit allowed_domains entry"
    );
  }
  for (let i = 0; i < input.allowedDomains.length; i += 1) {
    const domain = input.allowedDomains[i];
    if (domain === undefined || !isValidAllowedDomain(domain)) {
      throw new VaultPolicyViolationError(
        `V1 vault policy rejected invalid allowed_domains entry at index ${i}`
      );
    }
  }
}
