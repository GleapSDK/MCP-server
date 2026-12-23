import type { z } from "zod";
import type { customSender } from "../schemas/emailSender.schema.js";

export type CustomSender = z.infer<typeof customSender>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * The write fields for a custom sender: undefined changes nothing, null removes it. The API replaces an email's
 * config as a whole, so the rest of the stored one is sent back with it.
 */
export const customSenderFields = (sender: CustomSender | null | undefined, storedConfig?: unknown): { config?: Record<string, unknown> } => {
  if (sender === undefined) return {};
  const { customSender: _replaced, ...rest } = isRecord(storedConfig) ? storedConfig : {};
  return { config: sender ? { ...rest, customSender: sender } : rest };
};

/** The custom sender a stored email goes out with, or null when it uses the default one. */
export const storedCustomSender = (config: unknown): unknown =>
  isRecord(config) && isRecord(config.customSender) && config.customSender.senderEmail ? config.customSender : null;
