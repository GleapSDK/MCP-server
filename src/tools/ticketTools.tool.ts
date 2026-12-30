import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallTicketToolArgs, ListTicketToolsArgs } from "../schemas/ticketTools.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { currentAgentSessionId } from "../utils/agentSession.js";
import { gleapGetData, gleapPost } from "../utils/api.js";
import { failure, SESSION_ID_RE } from "../utils/kaiSession.js";

/**
 * Operator's ticket tools (billing, shop) for a coding session working a ticket. Gleap decides every call by the
 * workspace's rules, the way it decides Operator's own: this server passes the call on and shows the outcome.
 */

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

/** The outcomes Gleap answers with (the Server's OutsideToolOutcome). */
const OUTCOMES = { ran: "ran", refused: "refused", waits: "waits_for_approval" } as const;

const LIST_TOOL = "list_ticket_tools";

const NO_SESSION = "Pass sessionId: the 24-char Gleap coding-session id of the ticket you work on (your kickoff or a report_progress result names it).";

/** A connected app or a feature request check can take longer than Gleap's own answers; the Server decides, runs and answers in one call. */
const CALL_TIMEOUT_MS = 60_000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const sessionOf = (sessionId: string | undefined): string | null => {
  const id = textOf(sessionId) || textOf(currentAgentSessionId());
  return SESSION_ID_RE.test(id) ? id : null;
};

const asksFirstOf = (tool: Record<string, unknown>): string => (tool.asksFirst === true ? " (asks first: each call waits for a person's yes)" : "");

const toolLine = (tool: Record<string, unknown>): string =>
  `- ${textOf(tool.name)}${asksFirstOf(tool)}: ${textOf(tool.description)}\n  input: ${JSON.stringify(tool.inputSchema ?? {})}`;

/** A workspace with many connected tools: the whole list with every schema is too long to read, so it names them and one call shows a tool's input. */
const LONG_LIST = 12;
const SHORT_DESCRIPTION = 240;
/** Some agents read only the first 10,000 characters of an answer and lose the middle: a longer list is names alone. */
const READABLE_CHARACTERS = 9_000;
const MAX_FOUND = 5;
const HOW_TO_FIND_ONE = "These are the names alone. Before you call one, call list_ticket_tools again with `tool` set to its name, or with `search` and one or two words (e.g. banner), to see what it does and its input. Those marked * wait for a person's yes: calling one is how you ask for it.";
const HOW_TO_SEE_ONE = "Input schemas are left out of this long list: call list_ticket_tools again with `tool` set to a name to see that tool's input before you call it.";

const shortDescriptionOf = (tool: Record<string, unknown>): string => textOf(tool.description).slice(0, SHORT_DESCRIPTION);
const shortTool = (tool: Record<string, unknown>): Record<string, unknown> => ({
  name: tool.name,
  description: shortDescriptionOf(tool),
  ...(tool.asksFirst === true ? { asksFirst: true } : {}),
});
const shortLine = (tool: Record<string, unknown>): string => `- ${textOf(tool.name)}${asksFirstOf(tool)}: ${shortDescriptionOf(tool)}`;

const nameOf = (tool: Record<string, unknown>): string => `${textOf(tool.name)}${tool.asksFirst === true ? "*" : ""}`;

/** The tools that fit the words best: a word in the name counts more than one in the description. */
const foundTools = (tools: Record<string, unknown>[], search: string): Record<string, unknown>[] => {
  const words = search.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
  const scoreOf = (tool: Record<string, unknown>): number => {
    const [name, description] = [textOf(tool.name).toLowerCase(), textOf(tool.description).toLowerCase()];
    return words.reduce((score, word) => score + (name.includes(word) ? 3 : 0) + (description.includes(word) ? 1 : 0), 0);
  };
  return tools
    .map((tool) => ({ tool, score: scoreOf(tool) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ tool }) => tool);
};

/** What one call's outcome tells the agent: the words come from Gleap, the framing from here. */
const outcomeResponse = (answer: Record<string, unknown>): GleapApiResponse => {
  const tool = textOf(answer.tool);
  const outcome = textOf(answer.outcome);
  if (outcome === OUTCOMES.refused) {
    const reason = textOf(answer.reason) || "The workspace's rules do not allow this here.";
    return {
      isError: true,
      content: [{ type: "text", text: `Refused by the workspace's rules: ${reason} Do not retry; tell your operator in one line, they can do it in Gleap themselves.` }],
      structuredContent: { ...answer, error: true },
    };
  }
  if (outcome === OUTCOMES.waits) {
    const summary = textOf(answer.summary);
    return {
      content: [`Waits for a teammate's approval${summary ? `: ${summary}` : ""}.`, textOf(answer.next)]
        .filter((text) => text.length > 0)
        .map((text) => ({ type: "text" as const, text })),
      structuredContent: answer,
    };
  }
  return {
    content: [{ type: "text", text: `${tool} ran${answer.ticketId === null ? "" : " on the ticket"}.\n${JSON.stringify(answer.result ?? null, null, 2)}` }],
    structuredContent: answer,
  };
};

/** The list, one tool of it, or the tools that fit a few words: also what a call to the list through call_ticket_tool gets. */
const listTicketTools = async ({ sessionId, tool, search }: { sessionId?: string; tool?: string; search?: string }): Promise<GleapApiResponse> => {
  const session = sessionOf(sessionId);
  if (!session) return failure(NO_SESSION);
  const fetched = await gleapGetData(`/gleapcode/sessions/${session}/ticket-tools`);
  if ("error" in fetched) return fetched.error;
  const data = isRecord(fetched.data) ? fetched.data : {};
  const tools = Array.isArray(data.tools) ? data.tools.filter(isRecord) : [];
  const named = textOf(tool);
  if (named) {
    const one = tools.find((entry) => textOf(entry.name) === named);
    if (!one) return failure(`No ticket tool named ${named} here. If ${named} is one of your own tools, call it directly by its name. Call list_ticket_tools without \`tool\` for the names of the ticket tools.`);
    return { content: [{ type: "text", text: toolLine(one) }], structuredContent: { ...data, tools: [one] } };
  }
  const words = textOf(search);
  if (words) {
    const matches = foundTools(tools, words);
    const found = matches.slice(0, MAX_FOUND);
    const others = matches.slice(MAX_FOUND).map(nameOf);
    if (!found.length) {
      return { content: [{ type: "text", text: `No ticket tool here matches "${words}". Call list_ticket_tools without \`search\` for all names.` }], structuredContent: { ...data, tools: [] } };
    }
    // First, so that an agent which reads only the start of a long answer still learns of them.
    const note = others.length ? `Also matching, by name alone: ${others.join(", ")}. Call list_ticket_tools with \`tool\` set to a name to see its input.` : "";
    const text = [note, ...found.map(toolLine)].filter(Boolean).join("\n");
    return { content: [{ type: "text", text }], structuredContent: { ...data, ...(note ? { note } : {}), tools: found } };
  }
  if (tools.length > LONG_LIST) {
    const short = tools.map(shortTool);
    if (JSON.stringify(short).length > READABLE_CHARACTERS) {
      const names = tools.map(nameOf);
      return { content: [{ type: "text", text: `${names.join(", ")}\n\n${HOW_TO_FIND_ONE}` }], structuredContent: { ...data, tools: names, note: HOW_TO_FIND_ONE } };
    }
    return { content: [{ type: "text", text: `${short.map(shortLine).join("\n")}\n\n${HOW_TO_SEE_ONE}` }], structuredContent: { ...data, tools: short, note: HOW_TO_SEE_ONE } };
  }
  const text = tools.length ? tools.map(toolLine).join("\n") : "No ticket tools on this ticket: the workspace has no billing or shop connected, or its rules leave them out.";
  return { content: [{ type: "text", text }], structuredContent: { ...data, tools } };
};

export const registerTicketToolTools = (server: McpServer): void => {
  server.registerTool(
    LIST_TOOL,
    {
      title: "List Ticket Tools",
      description:
        "List the tools Gleap's own agent uses on a ticket that your coding session works and that have no tool of their own here: the customer's billing (look up invoices and subscriptions, a portal link, request a refund or another billing change) and their shop orders (look up an order, request a return or refund). Only the tools the workspace's rules let an agent use on this ticket are listed, each with its input schema; a long list names the tools only: `tool` shows one tool's input, `search` the tools that fit a few words. Call one with call_ticket_tool. Needs your Gleap coding session (sessionId).",
      inputSchema: ListTicketToolsArgs.shape,
      annotations: { ...READ, idempotentHint: true },
    },
    listTicketTools,
  );

  server.registerTool(
    "call_ticket_tool",
    {
      title: "Call Ticket Tool",
      description:
        "Call one of the ticket tools list_ticket_tools shows, for the ticket your coding session works. Gleap checks every call against the workspace's rules, as for its own agent: it runs; or it is refused with the reason (do not retry); or it waits for a teammate's approval on a card in Gleap (a refund set to Ask first, for example), runs once when they approve, and the result says how to see where it stands. Ask your operator before you request a change for the customer, and never tell the customer it is done while it waits.",
      inputSchema: CallTicketToolArgs.shape,
      annotations: WRITE,
    },
    async ({ sessionId, tool, input }): Promise<GleapApiResponse> => {
      if (tool === LIST_TOOL) return listTicketTools({ sessionId, tool: textOf(input?.tool), search: textOf(input?.search) });
      const session = sessionOf(sessionId);
      if (!session) return failure(NO_SESSION);
      const response = await gleapPost(`/gleapcode/sessions/${session}/ticket-tools/${encodeURIComponent(tool)}`, { input: input ?? {} }, { timeoutMs: CALL_TIMEOUT_MS });
      if (response.isError) return response;
      return outcomeResponse(isRecord(response.structuredContent) ? response.structuredContent : {});
    },
  );
};
