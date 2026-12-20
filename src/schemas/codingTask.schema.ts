import { z } from "zod";

export const CODING_TASK_TOOL = "coding_task";

/** The actions of `coding_task` and the coding-agent tool each one runs. */
export const CODING_TASK_ACTIONS = {
  list: "list_tasks",
  take: "take_task",
  brief: "get_session_brief",
  plan: "update_plan",
  progress: "report_progress",
  result: "report_result",
  finish: "wrap_up",
} as const;

export type CodingTaskAction = keyof typeof CODING_TASK_ACTIONS;

export const CODING_TASK_ACTION_NAMES = ["help", "list", "take", "brief", "plan", "progress", "result", "finish"] as const;

const MAX_INPUT_FIELDS = 40;

export const CodingTaskArgs = z.object({
  action: z
    .enum(CODING_TASK_ACTION_NAMES)
    .describe(
      "help: the input of every action, call it first. list: the tasks you may take. take: claim a task (input: id, harness). brief: a session's kickoff (input: sessionId). plan: your plan as a checklist. progress: a status report, a question to the team or the pull request. result: how the run ended without a pull request. finish: the end-of-turn summary.",
    ),
  input: z
    .record(z.string().max(64), z.unknown())
    .refine((fields) => Object.keys(fields).length <= MAX_INPUT_FIELDS, `at most ${MAX_INPUT_FIELDS} fields`)
    .optional()
    .describe("The action's own fields, as `help` lists them, for example { \"id\": \"<task id>\", \"harness\": \"codex\" } for take. Leave out for help and list."),
});
