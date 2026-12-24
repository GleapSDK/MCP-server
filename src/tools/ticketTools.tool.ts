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

const NO_SESSION = "Pass sessionId: the 24-char Gleap coding-session id of the ticket you work on (your kickoff or a report_progress result names it).";

/** A connected app or a feature request check can take longer than Gleap's own answers; the Server decides, runs and answers in one call. */
const CALL_TIMEOUT_MS = 60_000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const sessionOf = (sessionId: string | undefined): string | null => {
  const id = textOf(sessionId) || textOf(currentAgentSessionId());
  return SESSION_ID_RE.test(id) ? id : null;
};

const toolLine = (tool: Record<string, unknown>): string =>
  `- ${textOf(tool.name)}${tool.asksFirst === true ? " (asks first: each call waits for a person's yes)" : ""}: ${textOf(tool.description)}\n  input: ${JSON.stringify(tool.inputSchema ?? {})}`;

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

export const registerTicketToolTools = (server: McpServer): void => {
  server.registerTool(
    "list_ticket_tools",
    {
      title: "List Ticket Tools",
      description:
        "List the tools Gleap's own agent uses on a ticket that your coding session works and that have no tool of their own here: the customer's billing (look up invoices and subscriptions, a portal link, request a refund or another billing change) and their shop orders (look up an order, request a return or refund). Only the tools the workspace's rules let an agent use on this ticket are listed, each with its input schema. Call one with call_ticket_tool. Needs your Gleap coding session (sessionId).",
      inputSchema: ListTicketToolsArgs.shape,
      annotations: { ...READ, idempotentHint: true },
    },
    async ({ sessionId }): Promise<GleapApiResponse> => {
      const session = sessionOf(sessionId);
      if (!session) return failure(NO_SESSION);
      const fetched = await gleapGetData(`/gleapcode/sessions/${session}/ticket-tools`);
      if ("error" in fetched) return fetched.error;
      const data = isRecord(fetched.data) ? fetched.data : {};
      const tools = Array.isArray(data.tools) ? data.tools.filter(isRecord) : [];
      const text = tools.length ? tools.map(toolLine).join("\n") : "No ticket tools on this ticket: the workspace has no billing or shop connected, or its rules leave them out.";
      return { content: [{ type: "text", text }], structuredContent: { ...data, tools } };
    },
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
      const session = sessionOf(sessionId);
      if (!session) return failure(NO_SESSION);
      const response = await gleapPost(`/gleapcode/sessions/${session}/ticket-tools/${tool}`, { input: input ?? {} }, { timeoutMs: CALL_TIMEOUT_MS });
      if (response.isError) return response;
      return outcomeResponse(isRecord(response.structuredContent) ? response.structuredContent : {});
    },
  );
};
