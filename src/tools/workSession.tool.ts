import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import { AnswerTeammateArgs, AskHumanArgs, ReplyToCustomerArgs, TellTeamArgs } from "../schemas/workSession.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { gleapPost } from "../utils/api.js";
import { failure, withLines } from "../utils/kaiSession.js";

/**
 * How a work session (Gleap's agent working a task) reaches people. Registered for that session's own connection only
 * (`workSessionId`, utils/credentials.ts), and each call goes to that session's route: no argument names another one.
 * Gleap checks the session against the run's key and decides whether a reply is sent or waits for a person.
 */

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const REACHES_CUSTOMER = { ...WRITE, openWorldHint: true } as const;

const UNKNOWN_OUTCOME = "Gleap did not say what happened to this. Do not send it again: end your turn and say that it is unclear.";

/** Why the answers cannot stand on a card, or null. */
const answersRefusalOf = ({ options, recommended }: Pick<z.infer<typeof AskHumanArgs>, "options" | "recommended">): string | null => {
  if (!options) return "Not asked: send `options`, the two to four answers the person can pick from, each with what happens then. They can always write their own answer.";
  const labels = options.map(({ label }) => label.toLowerCase());
  if (new Set(labels).size < labels.length) return "Not asked: two options have the same label. Name each answer differently.";
  if (recommended && !labels.includes(recommended.toLowerCase())) return "Not asked: `recommended` names none of the options. Use the label of one of them.";
  return null;
};

/** What the agent reads for each `status` the route answers with. */
type Outcomes = Readonly<Record<string, string>>;

/**
 * The tools a work session calls in nearly every turn. Claude Code defers a connector's tools and loads them with a
 * tool search first, which is one more model round before the first answer: these stay in the prompt from the start
 * (measured on a teammate's question: 7.0 s to the answer became 4.7 s, 5 to 6 model calls became 4).
 */
const WORK_SESSION_CORE_TOOLS: ReadonlySet<string> = new Set([
  "reply_to_customer",
  "answer_teammate",
  "tell_team",
  "ask_human",
  "search_knowledgebase",
  "draft_reply_to_composer",
  "get_ticket_messages",
  "list_ticket_tools",
  "call_ticket_tool",
]);

/**
 * Mark the core tools as always loaded in `tools/list`. MCP SDK 1.17 has no `_meta` on registerTool, so the list
 * handler is wrapped, as linkToolsToKaiSessionView does: call AFTER every tool is registered.
 */
export const keepWorkSessionToolsLoaded = (server: McpServer): void => {
  const handlers = (server.server as any)?._requestHandlers as Map<string, (req: any, extra: any) => Promise<any>> | undefined;
  const inner = handlers?.get("tools/list");
  if (!handlers || !inner) return;
  handlers.set("tools/list", async (req, extra) => {
    const res = await inner(req, extra);
    for (const tool of res?.tools ?? []) {
      if (WORK_SESSION_CORE_TOOLS.has(tool.name)) tool._meta = { ...(tool._meta ?? {}), "anthropic/alwaysLoad": true };
    }
    return res;
  });
};

export const registerWorkSessionTools = (server: McpServer, sessionId: string): void => {
  const post = async (args: { route: string; body: Record<string, unknown>; outcomes: Outcomes }): Promise<GleapApiResponse> => {
    const response = await gleapPost(`/gleapcode/sessions/${sessionId}/work/${args.route}`, args.body);
    if (response.isError) return response;
    const outcome = new Map(Object.entries(args.outcomes)).get(`${response.structuredContent?.status}`);
    return outcome ? withLines({ ...response, content: [] }, [outcome]) : failure(UNKNOWN_OUTCOME);
  };

  server.registerTool(
    "reply_to_customer",
    {
      title: "Reply to Customer",
      description:
        "Write to the customer of the conversation you work on. The customer reads this text, and nothing else you write. The result says `sent` (the customer has it) or `drafted` (it waits in Gleap and a person sends it, so the customer has not read it yet). Either way it is handed over: do not send the same reply again. For a teammate's question use answer_teammate.",
      inputSchema: ReplyToCustomerArgs.shape,
      annotations: REACHES_CUSTOMER,
    },
    ({ text }) =>
      post({
        route: "reply",
        body: { text },
        outcomes: {
          sent: "Sent: the customer has your reply.",
          drafted: "Drafted, not sent yet: a person reads your reply in Gleap and sends it. Do not send it again, and do not say that the customer has been told.",
        },
      }),
  );

  server.registerTool(
    "answer_teammate",
    {
      title: "Answer Teammate",
      description:
        "Answer the teammate who asked you something in Gleap. They read it in the side pane next to the ticket, or in the conversation of a task that has no ticket; the customer never sees it. Use it when the task says a teammate waits for you.",
      inputSchema: AnswerTeammateArgs.shape,
      annotations: WRITE,
    },
    ({ text }) => post({ route: "answer-teammate", body: { text }, outcomes: { sent: "Sent: the teammate who asked has your answer." } }),
  );

  server.registerTool(
    "tell_team",
    {
      title: "Tell Team",
      description:
        "Leave a note for the team on the ticket you work on, or in the conversation of a task that has no ticket. The customer never sees it. Only when a teammate, the workspace's instructions or your own instructions ask for one: never a summary of your work, a finding or a status on your own. When a person must do or decide something use ask_human: nobody has to answer a note.",
      inputSchema: TellTeamArgs.shape,
      annotations: WRITE,
    },
    ({ text }) => post({ route: "team-note", body: { text }, outcomes: { sent: "The team has your note." } }),
  );

  server.registerTool(
    "ask_human",
    {
      title: "Ask Human",
      description:
        "Ask a person on the team to decide something you may not decide: money, deletions, account and plan changes, or a choice only the team can make. Never use it to have a person look up, run or send what one of your tools can do: call that tool, and when it needs a yes, the call itself asks for it. They read it as a card in Gleap; the customer never sees it. Nothing happens until they decide, and their decision comes back to you as a new task. Ask one question at a time, with the facts they need. To hand the ticket over because the customer wants a person (your instructions say when), set customerWantsPerson: the team gets it at once, and Gleap tells the customer that a teammate takes over.",
      inputSchema: AskHumanArgs.shape,
      annotations: WRITE,
    },
    ({ question, facts, proposal, options, recommended, customerWantsPerson }) => {
      if (!customerWantsPerson) {
        const refusal = answersRefusalOf({ options, recommended });
        if (refusal) return failure(refusal);
      }
      return post({
        route: "ask-human",
        body: {
          question,
          facts,
          ...(proposal ? { proposal } : {}),
          ...(customerWantsPerson ? { customerWantsPerson: true } : { options, ...(recommended ? { recommended } : {}) }),
        },
        outcomes: {
          waiting: "Asked: this waits for a person on the team. Do not ask again and do not look for another way. Finish what does not depend on it, then end your turn: their decision comes back to you as a new task.",
          handed_over: "Handed over: a person on the team has the ticket now, and Gleap tells the customer that a teammate takes over. Write nothing more to them and end your turn.",
        },
      });
    },
  );
};
