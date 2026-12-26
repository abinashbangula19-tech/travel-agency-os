import {
  inquiryStatusAuditLogs,
  inquiryStatusEnum,
  tripInquiries,
  type DbClient,
} from "@travel-os/db";
import { eq } from "drizzle-orm";
import { z } from "zod";

export const InquiryStatusSchema = z.enum(inquiryStatusEnum.enumValues);
export type InquiryStatus = z.infer<typeof InquiryStatusSchema>;

export const TripDraftSchema = z.object({
  destination: z.string().optional(),
  approxDates: z.string().optional(),
  durationDays: z.number().int().positive().optional(),
  groupSize: z.number().int().positive().optional(),
  budgetMinInr: z.number().int().nonnegative().optional(),
  budgetMaxInr: z.number().int().nonnegative().optional(),
  pace: z.string().optional(),
  dietary: z.string().optional(),
  notes: z.string().optional(),
});

export type TripDraft = z.infer<typeof TripDraftSchema>;

const TransitionInquiryStatusSchema = z.object({
  inquiryId: z.string().uuid(),
  toStatus: InquiryStatusSchema,
  actor: z.string().trim().min(1),
  reason: z.string().trim().min(1),
});

export type TransitionInquiryStatusInput = z.infer<
  typeof TransitionInquiryStatusSchema
>;

export interface TransitionInquiryStatusResult {
  inquiryId: string;
  fromStatus: InquiryStatus;
  toStatus: InquiryStatus;
  auditLogId: string;
}

const SetInquiryBotPausedSchema = z.object({
  inquiryId: z.string().uuid(),
  paused: z.boolean(),
  actor: z.string().trim().min(1),
  reason: z.string().trim().min(1),
});

export type SetInquiryBotPausedInput = z.infer<
  typeof SetInquiryBotPausedSchema
>;

export interface SetInquiryBotPausedResult {
  inquiryId: string;
  botPaused: boolean;
  shouldConsolidateMemory: boolean;
}

export class InquiryNotFoundError extends Error {
  readonly code = "INQUIRY_NOT_FOUND" as const;
  readonly inquiryId: string;

  constructor(inquiryId: string) {
    super(`Trip inquiry "${inquiryId}" was not found`);
    this.name = "InquiryNotFoundError";
    this.inquiryId = inquiryId;
  }
}

export function isTripDraftQualified(draft: TripDraft): boolean {
  const hasDestination = (draft.destination?.trim().length ?? 0) > 0;
  const hasGroupSize =
    draft.groupSize !== undefined &&
    Number.isFinite(draft.groupSize) &&
    draft.groupSize >= 1;
  const hasDates = (draft.approxDates?.trim().length ?? 0) > 0;
  const hasBudget =
    draft.budgetMaxInr !== undefined &&
    Number.isFinite(draft.budgetMaxInr) &&
    draft.budgetMaxInr > 0;

  return hasDestination && hasGroupSize && (hasDates || hasBudget);
}

export async function transitionInquiryStatus(
  db: DbClient,
  input: TransitionInquiryStatusInput,
): Promise<TransitionInquiryStatusResult> {
  const parsed = TransitionInquiryStatusSchema.parse(input);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: tripInquiries.id,
        status: tripInquiries.status,
      })
      .from(tripInquiries)
      .where(eq(tripInquiries.id, parsed.inquiryId))
      .for("update");

    if (!current) {
      throw new InquiryNotFoundError(parsed.inquiryId);
    }

    const now = new Date();
    await tx
      .update(tripInquiries)
      .set({
        status: parsed.toStatus,
        updatedAt: now,
      })
      .where(eq(tripInquiries.id, parsed.inquiryId));

    const [auditLog] = await tx
      .insert(inquiryStatusAuditLogs)
      .values({
        inquiryId: parsed.inquiryId,
        fromStatus: current.status,
        toStatus: parsed.toStatus,
        actor: parsed.actor,
        reason: parsed.reason,
        createdAt: now,
      })
      .returning({ id: inquiryStatusAuditLogs.id });

    if (!auditLog) {
      throw new Error("Failed to insert inquiry status audit log");
    }

    return {
      inquiryId: parsed.inquiryId,
      fromStatus: current.status,
      toStatus: parsed.toStatus,
      auditLogId: auditLog.id,
    };
  });
}

export async function setInquiryBotPaused(
  db: DbClient,
  input: SetInquiryBotPausedInput,
): Promise<SetInquiryBotPausedResult> {
  const parsed = SetInquiryBotPausedSchema.parse(input);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: tripInquiries.id,
        botPaused: tripInquiries.botPaused,
      })
      .from(tripInquiries)
      .where(eq(tripInquiries.id, parsed.inquiryId))
      .for("update");

    if (!current) {
      throw new InquiryNotFoundError(parsed.inquiryId);
    }

    const prevPaused = current.botPaused;
    await tx
      .update(tripInquiries)
      .set({
        botPaused: parsed.paused,
        updatedAt: new Date(),
      })
      .where(eq(tripInquiries.id, parsed.inquiryId));

    return {
      inquiryId: parsed.inquiryId,
      botPaused: parsed.paused,
      shouldConsolidateMemory: prevPaused === true && parsed.paused === false,
    };
  });
}
