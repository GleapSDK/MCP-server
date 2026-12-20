import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { CODING_TASK_ACTIONS, CodingTaskArgs, type CodingTaskAction } from "../schemas/codingTask.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { validationErrorResponse, wrapResponse } from "../utils/api.js";
import type { ToolRegistry } from "../utils/toolRegistry.js";

/**
 * `coding_task`: the coding-agent tools behind one name. ChatGPT cannot list
 * them (its list has to stay under OpenAI's 128 tools, utils/chatgptTools.ts),
 * so a task Gleap opens in ChatGPT or Codex had no tool to take it with. Each
 * action runs the tool it names, with that tool's own input check and guards.
 */

export const CODING_TASK_TOOL = "coding_task";

const isAction = (action: string): action is CodingTaskAction => action in CODING_TASK_ACTIONS;

const help = (tools: ToolRegistry): GleapApiResponse =>
  wrapResponse({
    actions: Object.fromEntries(
      Object.entries(CODING_TASK_ACTIONS).map(([action, tool]) => [
        action,
        { tool, input: z.toJSONSchema(z.object(tools.get(tool)?.inputSchema ?? {}), { io: "input", unrepresentable: "any" }) },
      ]),
    ),
  });

const problemsOf = (error: z.ZodError): string =>
  error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ");

export const registerCodingTaskTool = (server: McpServer, tools: ToolRegistry) => {
  server.registerTool(
    CODING_TASK_TOOL,
    {
      title: "Coding Task",
      description:
        "Work a Gleap coding task from this app: the one tool for a task Gleap handed to you (a prompt that names take_task, a Gleap coding session or a task id). Pass an `action` and that action's fields as `input`. Typical order: take (claim the task; returns the session id and its brief), plan, progress while you work (also asks your team a question and reports the pull request), then finish; result when the run ends without a pull request; brief reads a session's kickoff again; list shows the tasks waiting for a coding agent. Call help once for the exact fields of every action. Where a prompt names take_task, get_session_brief, update_plan, report_progress, report_result or wrap_up and you have no tool of that name, use this tool's action instead. Returns what the action's tool returns. Not for reading or answering tickets: use the ticket tools for that.",
      inputSchema: CodingTaskArgs.shape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ action, input }, extra): Promise<GleapApiResponse> => {
      if (!isAction(action)) return help(tools);
      const name = CODING_TASK_ACTIONS[action];
      const tool = tools.get(name);
      if (!tool) return validationErrorResponse(`The action ${action} is not available on this connection.`);
      const parsed = z.object(tool.inputSchema).safeParse(input ?? {});
      if (!parsed.success) {
        return validationErrorResponse(`Invalid input for ${action}: ${problemsOf(parsed.error)}. Call coding_task with action help for the fields.`);
      }
      return tool.handler(parsed.data, extra) as Promise<GleapApiResponse>;
    },
  );
};
