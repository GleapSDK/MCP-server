import { z } from "zod";

// A ticket id, with or without the "#" Gleap shows before it.
const TICKET_ID = z
  .string()
  .regex(/^#?[a-f0-9]{24}$/i, "a ticket id: 24 hex characters")
  .transform((id) => id.replace(/^#/, ""))
  .describe("The conversation's ticket id (24 hex characters), as get_ticket_messages and the to do list give it.");

/** The Server's limit per call: the copied prompt lists at most 20 conversations. */
export const MAX_ANSWERS = 20;
/** Per dismiss call. */
export const MAX_CONVERSATIONS = 50;
export const MAX_GAPS = 20;

export const SaveKnowledgeAnswersArgs = z.object({
  answers: z
    .array(
      z.object({
        ticketId: TICKET_ID,
        answer: z
          .string()
          .min(1)
          .max(4000)
          .describe("What Kai Support should have answered, written as the team would tell any customer: no names, emails or order numbers."),
      }),
    )
    .min(1)
    .max(MAX_ANSWERS)
    .describe(`The approved answers, one per conversation, at most ${MAX_ANSWERS} per call.`),
  replace: z
    .boolean()
    .optional()
    .describe("Only when the person asked for it: change a right answer a teammate saved before, or answer one a teammate marked right. Default false."),
});

/** The gaps of a to do that Dismiss takes off by name (the Server's dismissable reasons). */
const DISMISSABLE_REASONS = ["customer_data", "person_needed"] as const;

export const DismissKnowledgeGapsArgs = z.object({
  conversations: z
    .array(TICKET_ID)
    .max(MAX_CONVERSATIONS)
    .optional()
    .describe("Conversations that need no answer (a test, spam, not a support question): they leave the to dos, counted as \"The customer wanted a person\". At most 50."),
  gaps: z
    .array(
      z.object({
        reason: z
          .enum(DISMISSABLE_REASONS)
          .describe("customer_data: a gap of Connect a data source. person_needed: a gap of Teach skills."),
        need: z.string().min(1).max(200).describe("The gap's name exactly as the to do shows it, e.g. \"ticket records\"."),
      }),
    )
    .max(MAX_GAPS)
    .optional()
    .describe("Whole gaps of Connect a data source or Teach skills the team will not fix. At most 20."),
});
