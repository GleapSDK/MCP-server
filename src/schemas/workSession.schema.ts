import { z } from "zod";

/** The inputs of a work session's own tools: no session or ticket id, the connection names the session. */

const markdownText = (description: string) => z.string().trim().min(1).max(20_000).describe(`${description} Markdown works.`);

export const ReplyToCustomerArgs = z.object({
  text: markdownText("The message, exactly as the customer should read it: in their language, the answer first, short. No code, file names, ids or internals."),
});

export const AnswerTeammateArgs = z.object({
  text: markdownText("Your answer to the teammate who asked: the answer first, then what it rests on and what you could not check."),
});

export const TellTeamArgs = z.object({
  text: markdownText("The note for the team, in English: what you found or did, and what is still open."),
});

export const AskHumanArgs = z.object({
  question: z.string().trim().min(1).max(500).describe('The one decision you need, as a question a person can answer without reading the ticket ("Refund the second charge of $49.00?").'),
  facts: z.string().trim().min(1).max(8_000).describe("What the decision rests on: only what you saw for this case, and what you could not check. Markdown works."),
  proposal: z.string().trim().min(1).max(2_000).optional().describe("What you would do, and why in one sentence. Leave out when you have no pick."),
  customerWantsPerson: z.boolean().optional().describe("True when the customer asks for a person: the ticket goes to the team at once. Then `question` says what they want and `facts` is the brief for the teammate who takes over."),
});
