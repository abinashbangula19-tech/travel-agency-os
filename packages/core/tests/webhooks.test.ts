import { describe, expect, it } from "vitest";
import {
  InboundMessageEventSchema,
  InboundSupplierRfqReplySchema,
  OutboundMessageCommandSchema,
  signWebhookPayload,
  verifyWebhookSignature,
} from "../src/contracts/webhooks.js";

const SECRET = "s".repeat(32);

describe("webhook signing & verification", () => {
  it("accepts a valid HMAC-SHA256 signature within 300s skew", () => {
    const rawBody = JSON.stringify({ hello: "world" });
    const nowSec = 1_700_000_000;
    const { timestamp, signature } = signWebhookPayload(rawBody, SECRET, nowSec);
    expect(timestamp).toBe(String(nowSec));
    expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(
      verifyWebhookSignature({
        rawBody,
        timestamp,
        signature,
        secret: SECRET,
        nowSec: nowSec + 120,
      })
    ).toEqual({ valid: true });
    expect(
      verifyWebhookSignature({
        rawBody,
        timestamp,
        signature,
        secret: SECRET,
        nowSec: nowSec + 300,
      })
    ).toEqual({ valid: true });
    expect(
      verifyWebhookSignature({
        rawBody,
        timestamp,
        signature,
        secret: SECRET,
        nowSec: nowSec - 300,
      })
    ).toEqual({ valid: true });
  });

  it("rejects tampered body", () => {
    const nowSec = 1_700_000_000;
    const { timestamp, signature } = signWebhookPayload('{"a":1}', SECRET, nowSec);
    expect(
      verifyWebhookSignature({
        rawBody: '{"a":2}',
        timestamp,
        signature,
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });
  });

  it("rejects wrong secret and uppercase or unprefixed signatures", () => {
    const nowSec = 1_700_000_000;
    const rawBody = '{"a":1}';
    const { timestamp, signature } = signWebhookPayload(rawBody, SECRET, nowSec);

    expect(
      verifyWebhookSignature({
        rawBody,
        timestamp,
        signature,
        secret: "w".repeat(32),
        nowSec,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });

    expect(
      verifyWebhookSignature({
        rawBody,
        timestamp,
        signature: "",
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "missing_headers" });

    expect(
      verifyWebhookSignature({
        rawBody,
        timestamp,
        signature: signature.toUpperCase(),
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });

    expect(
      verifyWebhookSignature({
        rawBody,
        timestamp,
        signature: signature.slice("sha256=".length),
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });
  });

  it("rejects wrong-length signature without throwing", () => {
    const nowSec = 1_700_000_000;
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: String(nowSec),
        signature: "sha256=deadbeef",
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });
  });

  it("rejects timestamp skew greater than 300s in past or future", () => {
    const nowSec = 1_700_000_000;
    const past = signWebhookPayload("{}", SECRET, nowSec - 301);
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: past.timestamp,
        signature: past.signature,
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "timestamp_skew" });

    const future = signWebhookPayload("{}", SECRET, nowSec + 301);
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: future.timestamp,
        signature: future.signature,
        secret: SECRET,
        nowSec,
      })
    ).toEqual({ valid: false, reason: "timestamp_skew" });
  });

  it("rejects missing or non-numeric timestamp", () => {
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: "",
        signature: "sha256=00",
        secret: SECRET,
      })
    ).toEqual({ valid: false, reason: "missing_headers" });
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: "abc",
        signature: "sha256=00",
        secret: SECRET,
      })
    ).toEqual({ valid: false, reason: "invalid_timestamp" });
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: "-1700000000",
        signature: "sha256=00",
        secret: SECRET,
      })
    ).toEqual({ valid: false, reason: "invalid_timestamp" });
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: "1700000000.5",
        signature: "sha256=00",
        secret: SECRET,
      })
    ).toEqual({ valid: false, reason: "invalid_timestamp" });
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp: " 1700000000 ",
        signature: "sha256=00",
        secret: SECRET,
      })
    ).toEqual({ valid: false, reason: "invalid_timestamp" });
  });

  it("rejects empty secret safely without throwing on verify and throws on sign", () => {
    const nowSec = 1_700_000_000;
    const { timestamp, signature } = signWebhookPayload("{}", SECRET, nowSec);
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp,
        signature,
        secret: "",
        nowSec,
      })
    ).toEqual({ valid: false, reason: "invalid_signature" });
    expect(() => signWebhookPayload("{}", "", nowSec)).toThrow(
      /secret/i
    );
  });

  it("defaults timestampSec to current unix seconds when omitted", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { timestamp, signature } = signWebhookPayload("{}", SECRET);
    expect(Number(timestamp)).toBeGreaterThanOrEqual(nowSec - 1);
    expect(Number(timestamp)).toBeLessThanOrEqual(nowSec + 1);
    expect(
      verifyWebhookSignature({
        rawBody: "{}",
        timestamp,
        signature,
        secret: SECRET,
      })
    ).toEqual({ valid: true });
  });
});

describe("InboundMessageEventSchema", () => {
  it("parses Telegram /start ad simulation payload and rejects unknown channel", () => {
    const parsed = InboundMessageEventSchema.parse({
      idempotency_key: "tg:1001",
      channel: "telegram",
      channel_user_id: "98765",
      display_name: "Rohan",
      message_id: "10",
      text: "Hi, Goa trip for 6 college friends",
      referral: { source: "telegram_test", campaign_tag: "ad_goa_students_may" },
      occurred_at: "2026-12-26T06:00:00Z",
    });
    expect(parsed.referral?.campaign_tag).toBe("ad_goa_students_may");
    expect(() =>
      InboundMessageEventSchema.parse({ ...parsed, channel: "sms" })
    ).toThrow();
  });

  it("round-trips full WhatsApp CTWA payload with media and offset datetime", () => {
    const payload = {
      idempotency_key: "wa:wamid.12345",
      channel: "whatsapp" as const,
      channel_user_id: "919876543210",
      display_name: "Ananya Sharma",
      phone_e164: "+919876543210",
      message_id: "wamid.12345",
      text: "",
      media: {
        type: "document" as const,
        storage_ref_or_file_id: "inbound/wa/itinerary.pdf",
        mime: "application/pdf",
      },
      referral: {
        source: "meta_ads" as const,
        ad_id: "12020999888",
        ctwa_clid: "ARAk123456789",
        campaign_tag: "ad_kerala_honeymoon_q1",
        headline: "5N Kerala Escape",
        prefilled_text: "Send me Kerala package details",
      },
      occurred_at: "2026-12-26T11:30:00+05:30",
    };
    expect(InboundMessageEventSchema.parse(payload)).toEqual(payload);
    expect(() =>
      InboundMessageEventSchema.parse({
        ...payload,
        occurred_at: "2026-12-26T11:30:00",
      })
    ).toThrow();
  });
});

describe("OutboundMessageCommandSchema", () => {
  it("round-trips free_text with buttons and approved_template payloads", () => {
    const freeText = {
      idempotency_key: "out:1001",
      channel: "telegram" as const,
      channel_user_id: "98765",
      inquiry_id: "inq_123",
      traveler_id: "trv_456",
      message_kind: "free_text" as const,
      text: "Would you prefer beach cottages or a pool villa?",
      buttons: [
        { id: "opt_cottage", label: "Beach cottage" },
        { id: "opt_villa", label: "Pool villa" },
      ],
      last_inbound_at: "2026-12-26T06:00:00Z",
    };
    expect(OutboundMessageCommandSchema.parse(freeText)).toEqual(freeText);

    const template = {
      idempotency_key: "out:1002",
      channel: "whatsapp" as const,
      channel_user_id: "919876543210",
      inquiry_id: "inq_123",
      traveler_id: "trv_456",
      message_kind: "approved_template" as const,
      template_key: "trip_quote_ready_v1",
      template_vars: { name: "Rohan", destination: "Goa" },
      text: "Hi Rohan, your Goa quote is ready!",
    };
    expect(OutboundMessageCommandSchema.parse(template)).toEqual(template);

    expect(() =>
      OutboundMessageCommandSchema.parse({ ...template, message_kind: "raw_sms" })
    ).toThrow();
    expect(() =>
      OutboundMessageCommandSchema.parse({
        ...freeText,
        last_inbound_at: "not-a-timestamp",
      })
    ).toThrow();
  });
});

describe("InboundSupplierRfqReplySchema", () => {
  it("round-trips email and telegram replies and rejects web channel", () => {
    const emailReply = {
      idempotency_key: "rfq-email:msg-77",
      rfq_code: "RFQ-1042",
      channel: "email" as const,
      sender_handle: "reservations@goastays.example",
      text: "[RFQ-1042] 3 deluxe rooms available at INR 4,200/night CP.",
      attachment_ref: "rfq-replies/rfq-1042-rate.pdf",
      occurred_at: "2026-12-26T07:15:00Z",
    };
    expect(InboundSupplierRfqReplySchema.parse(emailReply)).toEqual(emailReply);

    const tgReply = {
      idempotency_key: "rfq-tg:501",
      channel: "telegram" as const,
      sender_handle: "@keraladmc",
      text: "Confirming availability for May dates",
      occurred_at: "2026-12-26T07:20:00Z",
    };
    expect(InboundSupplierRfqReplySchema.parse(tgReply)).toEqual(tgReply);

    expect(() =>
      InboundSupplierRfqReplySchema.parse({ ...tgReply, channel: "web" })
    ).toThrow();
    expect(() =>
      InboundSupplierRfqReplySchema.parse({
        ...tgReply,
        occurred_at: "2026-12-26 07:20:00",
      })
    ).toThrow();
  });
});
