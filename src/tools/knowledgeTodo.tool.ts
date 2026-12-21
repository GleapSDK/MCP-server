import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DismissKnowledgeGapsArgs, MAX_ANSWERS, MAX_CONVERSATIONS, MAX_GAPS, SaveKnowledgeAnswersArgs } from "../schemas/knowledgeTodo.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { gleapPost, validationErrorResponse, wrapResponse } from "../utils/api.js";
import { countOf, failed, isRecord } from "../utils/unknownValues.js";

// A repeat with the same arguments changes nothing more: a saved answer is skipped, a dismissed one stays dismissed.
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
// With replace, a save changes the right answer a teammate saved: clients should ask first.
const OVERWRITING_WRITE = { ...WRITE, destructiveHint: true } as const;

/** Why a conversation was skipped, and what to do instead (the Server's skip codes). */
const WHY: Record<string, string> = {
  not_found: "Not found in this project, or on a board the connected person cannot open.",
  no_answer: "The answer was empty.",
  no_kai_answer: "Kai Support gave no answer in this conversation, so there is nothing to correct. If the answer is needed, add it with create_snippet.",
  has_draft: "Gleap already drafted an answer for this conversation: the person approves or changes that draft on the To do page in Gleap.",
  already_answered: "A teammate already saved a right answer. Pass replace: true only if the person asked to change it.",
  marked_right: "A teammate marked Kai Support's answer right. Pass replace: true only if the person asked to answer it anyway.",
  failed: "Gleap could not save it. Try this one again later.",
};

// Only short strings from the API's lists reach the model, never more than the call could name.
const TEXT_CHARS = 300;
const textsOf = (value: unknown, max: number): string[] =>
  (Array.isArray(value) ? value : [])
    .filter((item): item is string => typeof item === "string")
    .slice(0, max)
    .map((text) => (text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS - 1)}…` : text));


const answersResultOf = (data: Record<string, unknown>) => {
  const results = (Array.isArray(data.results) ? data.results : []).filter(isRecord).slice(0, MAX_ANSWERS).map((row) => {
    const skip = typeof row.skip === "string" ? row.skip : null;
    return {
      ticketId: typeof row.ticketId === "string" ? row.ticketId : null,
      status: typeof row.status === "string" ? row.status : null,
      ...(skip ? { skip, why: WHY[skip] ?? "Skipped." } : {}),
      ...(typeof row.snippetId === "string" ? { snippetId: row.snippetId } : {}),
    };
  });
  return {
    type: "knowledge_answers_saved",
    saved: countOf(data.saved),
    changed: countOf(data.changed),
    skipped: countOf(data.skipped),
    left: countOf(data.left),
    results,
    note: "Saved answers are snippets Kai Support uses from now on; they leave the to dos. A snippet is changed or deleted in Gleap under Knowledge > Snippets.",
  };
};

export const registerKnowledgeTodoTools = (server: McpServer) => {
  server.registerTool(
    "save_knowledge_answers",
    {
      title: "Save Knowledge Answers",
      description:
        "Save the right answers for conversations Kai Support could not solve, on the Knowledge to dos in Gleap (Knowledge > Overview > To do): the same as a teammate typing it in \"The right answer\" and clicking Add answer. Each answer becomes a snippet for the customer's question, Kai Support uses it from then on, its wrong answer is marked wrong, and the conversation leaves the to do. Only call it with answers the person approved, after showing them first. Up to 20 per call. Returns, per conversation, saved, changed or skipped with why: a conversation without a Kai Support answer, one with a drafted answer waiting in Gleap, or one a teammate already answered or marked right is skipped (pass replace only when the person asks). For a help center article that said something wrong, fix the article too with update_help_center_article. To write knowledge that is not tied to a conversation, use create_snippet.",
      inputSchema: SaveKnowledgeAnswersArgs.shape,
      annotations: OVERWRITING_WRITE,
    },
    async (args): Promise<GleapApiResponse> => {
      const response = await gleapPost("/knowledgeoverview/fixes/answers", {
        answers: args.answers,
        ...(args.replace ? { replace: true } : {}),
      });
      if (failed(response)) return response;
      return wrapResponse(answersResultOf(isRecord(response.structuredContent) ? response.structuredContent : {}));
    },
  );

  server.registerTool(
    "dismiss_knowledge_gaps",
    {
      title: "Dismiss Knowledge Gaps",
      description:
        "Take what needs no answer off the Knowledge to dos in Gleap, as the Dismiss button does: conversations that were a test, spam or no support question leave the to dos (the report then counts them as \"The customer wanted a person\"), and whole gaps of Connect a data source or Teach skills the team will not fix leave their to do. No ticket is closed or changed. Only after the person agreed. Returns how many were dismissed, which conversations were not on the to dos, and which gap names match no gap there (use the name exactly as listed). To give a conversation the right answer instead, use save_knowledge_answers.",
      inputSchema: DismissKnowledgeGapsArgs.shape,
      annotations: WRITE,
    },
    async (args): Promise<GleapApiResponse> => {
      if (!args.conversations?.length && !args.gaps?.length) return validationErrorResponse("Name the conversations or gaps to dismiss.");
      const response = await gleapPost("/knowledgeoverview/fixes/dismiss", {
        ...(args.conversations?.length ? { conversations: args.conversations } : {}),
        ...(args.gaps?.length ? { gaps: args.gaps } : {}),
      });
      if (failed(response)) return response;
      const data = isRecord(response.structuredContent) ? response.structuredContent : {};
      return wrapResponse({
        type: "knowledge_gaps_dismissed",
        gaps: countOf(data.gaps),
        conversations: countOf(data.conversations),
        notFound: textsOf(data.notFound, MAX_CONVERSATIONS),
        gapsNotFound: textsOf(data.gapsNotFound, MAX_GAPS),
        skipped: textsOf(data.skipped, MAX_CONVERSATIONS + MAX_GAPS),
        left: countOf(data.left),
      });
    },
  );
};
