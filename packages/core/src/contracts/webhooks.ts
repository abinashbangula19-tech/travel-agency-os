import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const DEFAULT_MAX_SKEW_SEC = 300;
const TIMESTAMP_REGEX = /^\d+$/;
const SIGNATURE_REGEX = /^sha256=([0-9a-f]{64})$/;

const IsoDatetimeWithOffsetSchema = z.string().datetime({ offset: true });

export const InboundMessageEventSchema = z.object({
  idempotency_key: z.string().min(1),
  channel: z.enum(["telegram", "whatsapp", "web"]),
  channel_user_id: z.string().min(1),
  display_name: z.string().min(1).optional(),
  phone_e164: z.string().min(1).optional(),
  message_id: z.string().min(1),
  text: z.string(),
  media: z
    .object({
      type: z.enum(["image", "audio", "document"]),
      storage_ref_or_file_id: z.string().min(1),
      mime: z.string().min(1).optional(),
    })
    .optional(),
  referral: z
    .object({
      source: z.enum(["meta_ads", "telegram_test", "organic"]),
      ad_id: z.string().min(1).optional(),
      ctwa_clid: z.string().min(1).optional(),
      campaign_tag: z.string().min(1).optional(),
      headline: z.string().optional(),
      prefilled_text: z.string().optional(),
    })
    .optional(),
  occurred_at: IsoDatetimeWithOffsetSchema,
});

export type InboundMessageEvent = z.infer<typeof InboundMessageEventSchema>;

export const OutboundMessageCommandSchema = z.object({
  idempotency_key: z.string().min(1),
  channel: z.enum(["telegram", "whatsapp", "web"]),
  channel_user_id: z.string().min(1),
  inquiry_id: z.string().min(1),
  traveler_id: z.string().min(1),
  message_kind: z.enum(["free_text", "approved_template"]),
  template_key: z.string().min(1).optional(),
  template_vars: z.record(z.string(), z.string()).optional(),
  text: z.string(),
  buttons: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
      })
    )
    .optional(),
  last_inbound_at: IsoDatetimeWithOffsetSchema.optional(),
});

export type OutboundMessageCommand = z.infer<
  typeof OutboundMessageCommandSchema
>;

export const InboundSupplierRfqReplySchema = z.object({
  idempotency_key: z.string().min(1),
  rfq_code: z.string().min(1).optional(),
  channel: z.enum(["telegram", "email", "whatsapp"]),
  sender_handle: z.string().min(1),
  text: z.string(),
  attachment_ref: z.string().min(1).optional(),
  occurred_at: IsoDatetimeWithOffsetSchema,
});

export type InboundSupplierRfqReply = z.infer<
  typeof InboundSupplierRfqReplySchema
>;

export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec?: number
): { timestamp: string; signature: string } {
  if (!secret) {
    throw new Error("Webhook signing secret must not be empty");
  }
  const ts = timestampSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(ts) || ts < 0) {
    throw new Error("Webhook timestamp must be a non-negative integer");
  }
  const timestamp = String(ts);
  const digestHex = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return { timestamp, signature: `sha256=${digestHex}` };
}

export function verifyWebhookSignature(args: {
  rawBody: string;
  timestamp: string;
  signature: string;
  secret: string;
  nowSec?: number;
  maxSkewSec?: number;
}):
  | { valid: true }
  | {
      valid: false;
      reason:
        | "missing_headers"
        | "invalid_timestamp"
        | "timestamp_skew"
        | "invalid_signature";
    } {
  if (!args.timestamp.trim() || !args.signature.trim()) {
    return { valid: false, reason: "missing_headers" };
  }

  if (!TIMESTAMP_REGEX.test(args.timestamp)) {
    return { valid: false, reason: "invalid_timestamp" };
  }
  const ts = Number(args.timestamp);
  if (!Number.isSafeInteger(ts)) {
    return { valid: false, reason: "invalid_timestamp" };
  }

  const nowSec = args.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkewSec = args.maxSkewSec ?? DEFAULT_MAX_SKEW_SEC;
  if (
    !Number.isFinite(nowSec) ||
    !Number.isFinite(maxSkewSec) ||
    maxSkewSec < 0 ||
    Math.abs(nowSec - ts) > maxSkewSec
  ) {
    return { valid: false, reason: "timestamp_skew" };
  }

  if (!args.secret) {
    return { valid: false, reason: "invalid_signature" };
  }

  const match = SIGNATURE_REGEX.exec(args.signature);
  const sigHex = match?.[1];
  if (!sigHex) {
    return { valid: false, reason: "invalid_signature" };
  }

  const expected = createHmac("sha256", args.secret)
    .update(`${args.timestamp}.${args.rawBody}`, "utf8")
    .digest();
  const provided = Buffer.from(sigHex, "hex");

  if (provided.length !== expected.length) {
    return { valid: false, reason: "invalid_signature" };
  }
  if (!timingSafeEqual(provided, expected)) {
    return { valid: false, reason: "invalid_signature" };
  }

  return { valid: true };
}
