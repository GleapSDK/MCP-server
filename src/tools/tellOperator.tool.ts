import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TellOperatorArgs } from "../schemas/tellOperator.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { gleapGetData, gleapPost } from "../utils/api.js";
import { getSessionScope } from "../utils/credentials.js";
import { failure } from "../utils/kaiSession.js";

/**
 * A teammate's words to Operator on a ticket. Gleap answers `ok` wherever the words went, so who holds the ticket
 * (read before) decides what the result claims.
 */

const FOR_TEAMMATES_ONLY =
  "tell_operator speaks for the team and is not available in customer-scoped runs. This is a boundary, not a transient error: do not retry.";
const NOT_SHARED = "Operator is not shared with your operator in Gleap, so nothing was sent. An admin can share it with them.";
const SEE_THE_LOG = "Gleap took the words; the ticket's Operator tab shows where they went.";
/** The Operator log's entry that says where words for the ticket went. */
const PASSED_ON = "passed_on";
const PAUSED = "Operator is paused here: the coding session that runs on the ticket got them.";
const HOW_TO_REACH = "To have Operator work on it, call tell_operator again with giveTicket: true.";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

interface OperatorHold {
  /** Operator is the ticket's agent. Kai Support answering as the first line is not Operator. */
  holds: boolean;
  isPaused: boolean;
}

const operatorHoldOf = (state: unknown): OperatorHold => {
  const agent = isRecord(state) && isRecord(state.agent) ? state.agent : {};
  return { holds: agent.kai === true && agent.firstLine !== true, isPaused: agent.paused === true };
};

/** Operator does not hold the ticket: Gleap logs who got the words (another agent, a running fix) or that they stayed a note. */
const whereTheyWent = async (ticketPath: string): Promise<string> => {
  const log = await gleapGetData(`${ticketPath}/operator-log`, { quick: true });
  const entries = "data" in log && isRecord(log.data) && Array.isArray(log.data.entries) ? log.data.entries.filter(isRecord) : [];
  const last = entries.filter((entry) => entry.event === PASSED_ON).at(-1);
  return `${last?.text ?? ""}` || SEE_THE_LOG;
};

const outcome = (args: { text: string; reachedOperator: boolean; gaveTicket: boolean }): GleapApiResponse => ({
  content: [{ type: "text", text: args.text }],
  structuredContent: { message: args.text, reachedOperator: args.reachedOperator, gaveTicket: args.gaveTicket },
});

export const registerTellOperatorTool = (server: McpServer): void => {
  server.registerTool(
    "tell_operator",
    {
      title: "Tell Operator",
      description:
        "Pass your operator's words to Operator, Gleap's own agent that works on tickets: correct it, give it the cause or a fact it lacks, or ask for changes to its pull request. The words go to Operator and never to the customer; Operator writes to the customer itself, so say it in the words when the customer should get an answer. If Operator asked a question on the ticket, the words can answer it. If Operator does not hold the ticket, the words go to the agent or coding session that does, or are only kept as a note; pass giveTicket: true to give Operator the ticket first, which starts its work. The result says plainly whether Operator works with the words now (reachedOperator). To report the outcome of your own coding session use report_result or report_progress; to answer or send what waits on a card use answer_ticket_card.",
      inputSchema: TellOperatorArgs.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ ticketId, text, giveTicket }): Promise<GleapApiResponse> => {
      if (getSessionScope()) return failure(FOR_TEAMMATES_ONLY);
      const ticketPath = `/hard-tickets/tickets/${ticketId}`;
      const state = await gleapGetData(ticketPath);
      if ("error" in state) return state.error;
      if (isRecord(state.data) && state.data.mayUseOperator === false) return failure(NOT_SHARED);
      const operator = operatorHoldOf(state.data);
      const isOperatorOnIt = operator.holds && !operator.isPaused;

      // The ticket first: told before, another agent on the ticket would act on words meant for Operator.
      const gaveTicket = giveTicket === true && !isOperatorOnIt;
      if (gaveTicket) {
        const given = await gleapPost(`${ticketPath}/assign-agent`, {});
        if (given.isError) return given;
      }
      const told = await gleapPost(`${ticketPath}/tell`, { text });
      if (told.isError) {
        if (!gaveTicket) return told;
        return { ...told, content: [...told.content, { type: "text", text: "Operator has the ticket now, but did not get your words. Call tell_operator again without giveTicket." }] };
      }
      if (gaveTicket) return outcome({ text: "Operator has the ticket now and got your words. Nothing was sent to the customer by this call.", reachedOperator: true, gaveTicket });
      if (isOperatorOnIt) return outcome({ text: "Operator got your words. Nothing was sent to the customer by this call.", reachedOperator: true, gaveTicket });
      const where = operator.holds ? PAUSED : await whereTheyWent(ticketPath);
      return outcome({ text: `Operator does not work on this ticket, so it does not act on your words. ${where} ${HOW_TO_REACH}`, reachedOperator: false, gaveTicket });
    },
  );
};
