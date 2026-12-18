import { z } from "zod";

/**
 * The task queue for outside coding agents (Server `gleapcode/agent-tasks`): list the queued tasks this
 * connection may take, take one (it becomes a Gleap coding session), or file follow-up work.
 */

/** Server `WorkJobKind`. */
export const TASK_KINDS = ["fix", "build", "analysis"] as const;

/** Server `OUTSIDE_HARNESSES`: the app an outside agent runs in. */
export const TASK_HARNESSES = ["claude", "codex", "cursor", "antigravity"] as const;

const OBJECT_ID = /^[a-f0-9]{24}$/i;

export const ListTasksArgs = z.object({});

export const TakeTaskArgs = z.object({
  id: z.string().regex(OBJECT_ID, "must be a 24-char task id from list_tasks").describe("The task id list_tasks returned."),
  harness: z
    .enum(TASK_HARNESSES)
    .optional()
    .describe("The app you run in: claude, codex, cursor or antigravity (default claude). Gleap shows it as the task's runner."),
});

export const MakeTaskArgs = z.object({
  kind: z
    .enum(TASK_KINDS)
    .describe("build: new or changed behaviour. analysis: a read-only look that ends in a written answer, no code change. fix: a bug to fix."),
  title: z.string().trim().min(3).max(200).describe("What should be done, in a few words (\"Retry failed webhook deliveries\")."),
  brief: z
    .string()
    .trim()
    .min(20)
    .max(8000)
    .describe("Everything the agent that runs it needs: what to do and why, where in the code, what done looks like. Markdown."),
  ticketId: z
    .string()
    .regex(OBJECT_ID, "must be a 24-char ticket id")
    .optional()
    .describe("The ticket the work belongs to (its 24-char id, e.g. the ticketId of the task you took). Left out, Gleap makes a new task ticket."),
});
