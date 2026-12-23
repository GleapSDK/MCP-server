import { z } from "zod";

/** An email's own From name and address, instead of a teammate or the project's sender. */
export const customSender = z.object({
  senderName: z.string().trim().min(1).max(200).describe("From name recipients see."),
  senderEmail: z.string().trim().email().max(320).describe("Full From address, e.g. news@acme.com."),
}).strict().describe(
  "Send this email from its own name and address instead of the project's default sender address; it wins over sender. " +
  "The address must be on one of the workspace's sending domains: a draft may use one that is still waiting for its DNS records, publishing needs it verified.",
);

/** The same on an update tool, where null removes the stored one. */
export const customSenderUpdate = customSender.nullable().optional().describe(`${customSender.description} null goes back to the default sender.`);
