import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListTasksArgs, MakeTaskArgs, TakeTaskArgs } from "../schemas/taskQueue.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { gleapGetData, gleapPost } from "../utils/api.js";
import { failure, SESSION_TOOL_NAMES } from "../utils/kaiSession.js";

const ROUTE = "/gleapcode/agent-tasks";

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** One task as an agent needs it (Server `WorkJobDto`, projected). */
type TaskView = {
  id: string;
  title: string;
  kind: string;
  state: string;
  ticketId: string;
  ticketNumber: number | null;
  reports: number | null;
  priority: string;
  repositories: string[];
  queuedAt: string;
};

const taskViewOf = (task: Fields): TaskView => {
  const ticket = isRecord(task.ticket) ? task.ticket : {};
  const repositories = Array.isArray(task.repositories) ? task.repositories.filter(isRecord).map((repo) => text(repo.fullName)).filter(Boolean) : [];
  return {
    id: text(task.id),
    title: text(task.title),
    kind: text(task.kind),
    state: text(task.state),
    ticketId: text(task.ticketId),
    ticketNumber: count(ticket.bugId),
    reports: count(task.reports),
    priority: text(task.priority),
    repositories,
    queuedAt: text(task.queuedAt) || text(task.createdAt),
  };
};

/** "12 min", "3 h", "2 d": how long a task has waited since it was queued. */
const waitedFor = (since: string, now: number): string => {
  const at = Date.parse(since);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
};

const taskLine = (task: TaskView, now: number): string => {
  const waited = waitedFor(task.queuedAt, now);
  return [
    `${task.id} · ${task.kind} · ${task.title}`,
    task.ticketNumber !== null ? `ticket #${task.ticketNumber}` : null,
    task.reports !== null ? `${task.reports} report${task.reports === 1 ? "" : "s"}` : null,
    task.priority ? `priority ${task.priority}` : null,
    waited ? `waits ${waited}` : null,
    task.repositories.length ? `in ${task.repositories.join(", ")}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
};

const lines = (...texts: string[]): GleapApiResponse["content"] => texts.filter((t) => t.trim()).map((t) => ({ type: "text" as const, text: t }));

const listTasks = async (): Promise<GleapApiResponse> => {
  const fetched = await gleapGetData(ROUTE);
  if ("error" in fetched) return fetched.error;
  const raw = isRecord(fetched.data) && Array.isArray(fetched.data.tasks) ? fetched.data.tasks.filter(isRecord) : [];
  const tasks = raw.map(taskViewOf);
  const now = Date.now();
  if (!tasks.length) {
    const none = "No task waits in the Gleap queue for you right now.";
    return { content: lines(none), structuredContent: { tasks, count: 0, message: none } };
  }
  const intro = `${tasks.length} task${tasks.length === 1 ? "" : "s"} you may take, first to start first. Take one with take_task { id }.`;
  return {
    content: lines(intro, tasks.map((task) => taskLine(task, now)).join("\n")),
    structuredContent: { tasks, count: tasks.length, message: intro },
  };
};

const takeTask = async (args: { id: string; harness?: string }): Promise<GleapApiResponse> => {
  const res = await gleapPost(`${ROUTE}/${args.id}/take`, args.harness ? { harness: args.harness } : {});
  if (res.isError) return res;
  const result: unknown = res.structuredContent;
  const sessionId = isRecord(result) ? text(result.sessionId) : "";
  if (!isRecord(result) || !sessionId) return failure("Gleap did not return a coding session for this task. Call list_tasks and try again.");
  const task = isRecord(result.task) ? taskViewOf(result.task) : null;
  const brief = text(result.brief);
  const taken = `You took the task${task?.title ? ` "${task.title}"` : ""}. It is your Gleap coding session ${sessionId}: pass sessionId "${sessionId}" on every ${SESSION_TOOL_NAMES} call for it. Its brief follows; work it as the brief says.`;
  const noBrief = `Gleap returned no brief text: call get_session_brief with sessionId "${sessionId}".`;
  return {
    content: lines(taken, brief || noBrief),
    structuredContent: { sessionId, task, brief, message: brief ? taken : `${taken} ${noBrief}` },
  };
};

const makeTask = async (args: { kind: string; title: string; brief: string; ticketId?: string }): Promise<GleapApiResponse> => {
  const res = await gleapPost(ROUTE, { kind: args.kind, title: args.title, brief: args.brief, ...(args.ticketId ? { ticketId: args.ticketId } : {}) });
  if (res.isError) return res;
  const result: unknown = res.structuredContent;
  if (!isRecord(result) || !text(result.id)) return failure("Gleap did not confirm the task. Check list_tasks before you file it again.");
  const task = taskViewOf(result);
  const filed = `Filed the ${task.kind} task "${task.title}" (${task.id})${task.ticketNumber !== null ? ` on ticket #${task.ticketNumber}` : ""}. It waits for a person's OK in Gleap before any agent runs it; nothing more to do for it here.`;
  return { content: lines(filed), structuredContent: { task, message: filed } };
};

/** The task queue for outside coding agents: find work, take it, file follow-up work. */
export const registerTaskQueueTools = (server: McpServer) => {
  server.registerTool(
    "list_tasks",
    {
      title: "List Tasks",
      description:
        "The tasks waiting in your Gleap team's queue that you may take: fixes, builds and analyses a person or Operator queued for a coding agent. Use it when you look for work by yourself, before take_task. Returns at most 20, in the order they should start, one line each: task id, kind, title, ticket number, how many customer reports, priority, how long it waits and the repositories. Lists only tasks in repositories your workspace connected and on boards you may change. Empty when nothing waits.",
      inputSchema: ListTasksArgs.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (): Promise<GleapApiResponse> => listTasks(),
  );

  server.registerTool(
    "take_task",
    {
      title: "Take Task",
      description:
        "Take one task from list_tasks and work it in your own app: Gleap claims it for you (no other agent gets it) and makes it a Gleap coding session. Returns the session id and the session's brief (the ticket, what to do, the repository, the rules). Pass that sessionId on every report_progress, update_plan, wrap_up, report_result, share_screenshot and publish_artifact call for this task. Take one task at a time and only one you will work now. Refused when the task no longer waits (another agent took it, or a person changed it): call list_tasks again.",
      inputSchema: TakeTaskArgs.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ id, harness }): Promise<GleapApiResponse> => takeTask({ id, harness }),
  );

  server.registerTool(
    "make_task",
    {
      title: "Make Task",
      description:
        "File follow-up work you found but should not do in this run, as a task in your Gleap team's queue: a build (new or changed behaviour), an analysis (a read-only look that ends in a written answer) or a fix. A person approves it in Gleap before any agent runs it, so file it and go on with your own work. Pass ticketId to put it on the ticket it belongs to; left out, Gleap makes a new task ticket. Not for the work you were given: report that with report_progress.",
      inputSchema: MakeTaskArgs.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ kind, title, brief, ticketId }): Promise<GleapApiResponse> => makeTask({ kind, title, brief, ticketId }),
  );
};
