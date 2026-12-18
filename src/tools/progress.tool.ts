import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ReportProgressArgs } from "../schemas/progress.schema.js";
import { GleapApiResponse } from "../types/index.js";
import { gleapPost } from "../utils/api.js";
import { hookLine, operatorFeedbackLine, withMessage } from "../utils/kaiSession.js";

type ReportProgressQuestion = NonNullable<z.infer<typeof ReportProgressArgs>["question"]>;
type MoreQuestion = NonNullable<z.infer<typeof ReportProgressArgs>["moreQuestions"]>[number];

const NO_OWN_LIVE_MESSAGE = `Never send your own "it's fixed" or "it's live" message.`;

/**
 * One line per customer-message outcome (`fixMessages` in the
 * agent-progress response), appended to the tool result so the reporting
 * agent knows what became of its customerUpdateMessage / customerShipMessage
 * without digging through the response JSON. 'none' (nothing passed) gets
 * no line: feature-request runs deliberately pass neither message.
 */
const UPDATE_MESSAGE_STEER: Record<string, string> = {
  sent: "customerUpdateMessage: sent to the customer. Don't send another update yourself.",
  pending:
    "customerUpdateMessage: stored, not sent yet. Gleap sends it once a PR is registered for this session (status completed with prUrl).",
  skipped:
    "customerUpdateMessage: not sent, because this project doesn't tell customers when a PR opens. Don't send it yourself unless your operator tells you to.",
};

const SHIP_MESSAGE_STEER: Record<string, string> = {
  scheduled: `customerShipMessage: scheduled on the ticket. Gleap sends it when the fix is live, following the project's post-merge setting. ${NO_OWN_LIVE_MESSAGE}`,
  mode_none:
    "customerShipMessage: not used, because this project sends no \"it's live\" message after the merge. Don't send one yourself; if your update message promised one, tell your operator.",
  error:
    "customerShipMessage: could not be stored (see the response). Tell your operator so the follow-up isn't lost; don't send it yourself.",
};

/**
 * The project's fix-message rules and the team's instructions for customer
 * messages, as the server words them (`fixMessageRulesText` +
 * `customerReplyInstructions` on every agent-progress result: the same text
 * Kai Code's own prompt carries). The first report (working, investigating)
 * hands them to the agent before it writes the messages for its PR.
 */
const fixMessageRulesLines = (result: Record<string, any> | undefined): string[] => {
  const lines: string[] = [];
  const rules = typeof result?.fixMessageRulesText === "string" ? result.fixMessageRulesText.trim() : "";
  if (rules) lines.push(`What the customer hears about a fix in this project:\n${rules}`);
  const team = typeof result?.customerReplyInstructions === "string" ? result.customerReplyInstructions.trim() : "";
  if (team) lines.push(`Your team's instructions for customer messages (Operator follows them; let them shape your customerLine):\n${team}`);
  return lines;
};

const DRAFTING_STEER = `No customer message passed for this PR: Gleap writes the missing ones from the conversation and sends them by the project's rules. ${NO_OWN_LIVE_MESSAGE}`;

const fixMessageSteers = (result: Record<string, any> | undefined): string[] => {
  const fixMessages = result?.fixMessages;
  const lines =
    fixMessages && typeof fixMessages === "object"
      ? [UPDATE_MESSAGE_STEER[fixMessages.onTheWay], SHIP_MESSAGE_STEER[fixMessages.whenLive]]
      : [];
  if (result?.draftingFixMessages === true) lines.push(DRAFTING_STEER);
  return lines.filter((line): line is string => typeof line === "string");
};

/**
 * The phase every report carries: the agent's own, or the one its `status`
 * stands for. The Server takes `status` over `phase` (one fix status, SPEC
 * kai-support-drives); a Server from before the fix status requires a phase
 * and still files the report by it, so the two can deploy in either order.
 */
const reportedPhase = (args: { phase?: string; status?: string; step?: string; prUrl?: string }): string | undefined => {
  if (args.phase || !args.status) return args.phase;
  if (args.status === "working") return args.step ?? "investigating";
  if (args.status === "queued") return "investigating";
  if (args.status === "needs_input") return "blocked";
  if (args.status === "completed" && args.prUrl) return "pr_opened";
  return "done"; // completed without a PR, failed, cancelled
};

const trimmedOrUndefined = (text: string | undefined): string | undefined => text?.trim() || undefined;

const trimmedList = (list: string[] | undefined): string[] => (list ?? []).map((entry) => entry.trim()).filter(Boolean);

/** A question's trimmed fields, its blank options and links dropped (each option keeps its line); none when the prompt is blank. */
const cleanFields = (question: MoreQuestion): MoreQuestion | undefined => {
  const prompt = question.prompt.trim();
  if (!prompt) return undefined;
  const given = (question.options ?? []).map((option, index) => ({ option: option.trim(), line: question.descriptions?.[index]?.trim() ?? "" }));
  const kept = given.filter((entry) => entry.option);
  const options = kept.map((entry) => entry.option);
  const descriptions = kept.map((entry) => entry.line);
  const links = trimmedList(question.links);
  const recommended = trimmedOrUndefined(question.recommended);
  const why = trimmedOrUndefined(question.why);
  return {
    kind: question.kind,
    prompt,
    ...(options.length ? { options } : {}),
    ...(descriptions.some(Boolean) ? { descriptions } : {}),
    ...(recommended ? { recommended } : {}),
    ...(why ? { why } : {}),
    ...(links.length ? { links } : {}),
  };
};

const cleanQuestion = (question: ReportProgressQuestion | undefined): ReportProgressQuestion | undefined => {
  const fields = question ? cleanFields(question) : undefined;
  return question && fields ? { ...fields, audience: question.audience } : undefined;
};

const cleanMoreQuestions = (questions: MoreQuestion[] | undefined): MoreQuestion[] =>
  (questions ?? []).map((question) => cleanFields(question)).filter((question): question is MoreQuestion => !!question);

const refusal = (text: string, error: string): GleapApiResponse => ({
  isError: true,
  content: [{ type: "text", text }],
  structuredContent: { error },
});

/** What happened to the proof the report carried, in one line (the Server's `proof` note). */
const proofNoteLine = (note: unknown): string | null => {
  if (!note || typeof note !== "object") return null;
  const { stored, items, missing, error } = note as { stored?: boolean; items?: number; missing?: unknown; error?: string };
  if (!stored) return `Your proof was not saved: ${error ?? "try once more"}`;
  const left = Array.isArray(missing) && missing.length ? ` Not shared in this session, so left out: ${missing.join(", ")}.` : "";
  return `Your proof is saved with ${items === 1 ? "1 file" : `${items ?? 0} files`}.${left}`;
};

export const registerProgressTools = (server: McpServer) => {
  server.registerTool(
    "report_progress",
    {
      title: "Report Progress",
      description:
        "Report the status of your work on its Gleap coding session. It shows live on the ticket, in the inbox and in the session view; your session owns the ticket until it is solved. Each call is a full snapshot that replaces the last. Report every step change: status working with step investigating, reproduced or fixing, and a one-line message; add customerLine when the customer should hear something new: Gleap wakes Operator, which writes to them (you never write to the customer). When you need an answer, report needs_input with question instead of waiting silently. A question for your team (a product decision, an access you need) becomes a decision card on the ticket: send a short prompt (about 80 characters), why in one sentence, its options with one line each on what happens (descriptions), the recommended one and links, and up to three more questions at once in moreQuestions (answered together); an access request is answered Allow or Not now and never asks for a secret. When you open a PR, report completed with prUrl: Gleap checks it, and Operator tells the customer when it opens and when the fix is live, by the workspace's settings (customerUpdateMessage and customerShipMessage are not sent any more; feature requests: upvoters are notified on release). By default the ticket moves to Done when the PR merges to production (a project can switch this off; then it is done when the customer confirms it, or 24 hours after the last answer without a reply). With your PR also pass problem and fix: one to three simple sentences each for the team's Merge card, and your proof: what you did in the running product and what you saw, before and after, with a screenshot or short recording (media are file names you shared with share_screenshot); the tests passing is no proof, and without media noMediaReason says why. When the ticket is solved, send howSolved (one paragraph on how). If you cannot fix it, report failed with the reason. Name yourself with agentKind, agentName and device. Address the session with sessionId, or with ticketId to continue or start that ticket's session (the result names the session id). The older phase field still works (status wins). The result lists the project's fix-message rules, the team's instructions for customer messages, new customer messages, and carries the session file the Gleap plugin reads.",
      inputSchema: ReportProgressArgs.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({
      sessionId,
      ticketId,
      status,
      step,
      phase,
      message,
      question,
      moreQuestions,
      customerLine,
      prUrl,
      agentKind,
      agentName,
      device,
      customerUpdateMessage,
      customerShipMessage,
      howSolved,
      problem,
      fix,
      proof,
    }): Promise<GleapApiResponse> => {
      // Session-scoped since 2026-08: the retired /tickets/{id}/agent-progress
      // side-table is gone. Reports land on the CloudCodingSession that the
      // deeplink hand-off minted, so external work renders exactly like
      // cloud/bridge sessions (and the merge webhook closes the loop).
      // Without a session id (an app Gleap's button did not open), the
      // ticket addresses the report: the server continues the ticket's
      // external session or mints one, scoped to this MCP grant's project.
      const ticketRef = typeof ticketId === "string" ? ticketId.trim() : "";
      if (!sessionId && !ticketRef) {
        return refusal(
          "Pass sessionId (from your kickoff prompt) or, when your prompt names no session, the ticketId you are working on.",
          "sessionId or ticketId is required",
        );
      }
      if (!status && !phase) {
        return refusal(
          "Pass status: queued, working (with step investigating, reproduced or fixing), needs_input (with question), completed (with prUrl when you opened a PR), failed or cancelled.",
          "status is required",
        );
      }
      // needs_input without its question is the silent wait the fix status
      // ends: the team would see that the agent waits, not on what.
      const asked = cleanQuestion(question);
      if (status === "needs_input" && !asked) {
        return refusal(
          "status needs_input needs question: what you wait on ({ kind, prompt, audience, options, descriptions, recommended, why, links }).",
          "question is required with status needs_input",
        );
      }
      // The Server keeps the fix status. Each report is a full snapshot, so
      // every field goes along (blank texts dropped); repeats change nothing.
      const report = {
        status,
        step,
        phase: reportedPhase({ phase, status, step, prUrl }),
        message,
        question: asked,
        ...(asked?.audience === "team" && cleanMoreQuestions(moreQuestions).length ? { moreQuestions: cleanMoreQuestions(moreQuestions) } : {}),
        customerLine: trimmedOrUndefined(customerLine),
        prUrl,
        agentKind,
        agentName,
        device: trimmedOrUndefined(device),
        customerUpdateMessage,
        customerShipMessage,
        howSolved: trimmedOrUndefined(howSolved),
        problem: trimmedOrUndefined(problem),
        fix: trimmedOrUndefined(fix),
        proof: proof
          ? {
              did: proof.did.trim(),
              saw: proof.saw.trim(),
              notChecked: trimmedOrUndefined(proof.notChecked),
              noMediaReason: trimmedOrUndefined(proof.noMediaReason),
              ...(proof.media?.length ? { media: proof.media.map((m) => m.trim()) } : {}),
            }
          : undefined,
      };
      const res = sessionId
        ? await gleapPost(`/gleapcode/sessions/${sessionId}/agent-progress`, report)
        : await gleapPost(`/gleapcode/sessions/agent-progress`, { ...report, ticketId: ticketRef });
      if (res.isError) return res;
      const result = res.structuredContent as Record<string, any> | undefined;
      const steers = [...fixMessageSteers(result), ...fixMessageRulesLines(result)];
      if (!sessionId && typeof result?.sessionId === "string") {
        steers.unshift(`Reported on Gleap coding session ${result.sessionId}. Pass sessionId "${result.sessionId}" on your next report_progress calls.`);
      }
      // What the team asked for in Gleap leads; `hook` is the session file
      // for the Gleap plugin's hooks (contract §8). `stop` and the new
      // customer messages are every tool's (utils/agentSession.ts).
      const proofLine = proofNoteLine(result?.proof);
      if (proofLine) steers.push(proofLine);
      const feedback = operatorFeedbackLine(result);
      if (feedback) steers.unshift(feedback);
      const hook = hookLine(result);
      if (hook) {
        steers.push(hook);
        // The session file is the hook line: the JSON above does not repeat it (or its token).
        const { hook: _hook, ...rest } = result ?? {};
        res.content[0] = { type: "text", text: JSON.stringify(rest, null, 2) };
      }
      for (const text of steers) res.content.push({ type: "text", text });
      return steers.length ? { ...res, structuredContent: withMessage(result, steers) } : res;
    },
  );
};
