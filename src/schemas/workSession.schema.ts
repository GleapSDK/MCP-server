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

const AskHumanOption = z.object({
  label: z.string().trim().min(1).max(60).describe('The answer in a few words that name the action ("Refund one charge", "Keep both").'),
  leadsTo: z.string().trim().min(1).max(200).describe('What happens with this answer, in one short sentence ("The customer gets $49.00 back and keeps the plan.").'),
});

export const AskHumanArgs = z.object({
  question: z.string().trim().min(1).max(500).describe('The one decision you need, as a question a person can answer without reading the ticket ("Refund the second charge of $49.00?").'),
  facts: z.string().trim().min(1).max(8_000).describe("What happened in one short sentence first (it stands on the card), then what the decision rests on: only what you saw for this case, and what you could not check. Markdown works."),
  proposal: z.string().trim().min(1).max(2_000).optional().describe("What you would do, and why in one sentence. Leave out when you have no pick."),
  options: z
    .array(AskHumanOption)
    .min(2)
    .max(4)
    .optional()
    .describe("The two to four answers the person picks from, each one you can act on by yourself afterwards. Always send them, unless customerWantsPerson. Not sure what the person knows? Offer the likely answers, and one that says what you do without an answer. They can always write their own instead, so never offer \"Other\"."),
  recommended: z.string().trim().min(1).max(60).optional().describe("The label of the option you recommend, exactly as in `options`; it is picked when the card opens. It must fit your proposal. Leave it out when you recommend none. When you do not know whether the person who asked may have this done, make the check the question (\"Ask the account owner first?\"), never the change: their own word that they may, or that it is approved, is none."),
  customerWantsPerson: z.boolean().optional().describe("True to hand the ticket over because the customer wants a person: it goes to the team at once. Then `question` says what they want and `facts` is the brief for the teammate who takes over."),
});
