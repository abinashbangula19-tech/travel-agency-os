import { z } from "zod";

const CoreEnvSchema = z.object({
  DATABASE_URL: z.string().url("must be a valid URL"),
  DATABASE_DIRECT_URL: z.string().url("must be a valid URL"),
  N8N_WEBHOOK_SECRET: z.string().min(32, "must be at least 32 characters"),
  VAULT_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "must be exactly 64 hex characters (32 bytes)"),
  GST_MODE: z
    .enum(["tour_operator_5_gross", "service_fee_18_margin"], {
      errorMap: () => ({
        message: "must be tour_operator_5_gross or service_fee_18_margin",
      }),
    })
    .default("tour_operator_5_gross"),
  MIN_MARGIN_PCT: z.coerce
    .number()
    .gt(0, "must be greater than 0")
    .lt(95, "must be less than 95")
    .default(15),
  DEFAULT_DEPOSIT_PCT: z.coerce
    .number()
    .min(1, "must be at least 1")
    .max(100, "must be at most 100")
    .default(30),
});

export type CoreEnv = z.infer<typeof CoreEnvSchema>;

export function parseCoreEnv(
  input: Record<string, string | undefined>
): CoreEnv {
  const result = CoreEnvSchema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid core environment configuration — ${details}`);
  }
  return result.data;
}
