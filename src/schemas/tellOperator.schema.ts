import { z } from "zod";

export const TellOperatorArgs = z.object({
  ticketId: z
    .string()
    .regex(/^[a-f0-9]{24}$/i, "The ticket's 24-character id, not its number.")
    .describe("The ticket's 24-character id (get_ticket and the ticket searches return it)."),
  text: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .describe("What Operator should know or do, with the cause and the evidence. Written to Operator, not to the customer: say so when Operator should answer the customer, it may otherwise only answer the team."),
  giveTicket: z
    .boolean()
    .optional()
    .describe(
      "true: give Operator the ticket together with the words when it does not hold it (nobody, a teammate or another agent does). Operator then starts working on it with them. Leave out to only pass the words on.",
    ),
});
