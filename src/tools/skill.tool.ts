import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { GetSkillArgs, ListSkillsArgs } from "../schemas/skill.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { gleapGetData } from "../utils/api.js";
import { failure } from "../utils/kaiSession.js";

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

type Entry = { name?: unknown; title?: unknown; description?: unknown; version?: unknown; source?: unknown; owner?: unknown; files?: unknown };

const isEntry = (value: unknown): value is Entry => typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
const filesOf = (entry: Entry): string[] => (Array.isArray(entry.files) ? entry.files.filter((file): file is string => typeof file === "string") : []);

/** The skill's frontmatter as SKILL.md writes it, so a coding app can save the skill as it is. */
const frontmatterOf = (entry: Entry): string =>
  [
    "---",
    `name: ${textOf(entry.name)}`,
    `description: ${JSON.stringify(textOf(entry.description))}`,
    `version: ${typeof entry.version === "number" ? entry.version : "null"}`,
    `source: ${textOf(entry.source)}`,
    `owner: ${textOf(entry.owner)}`,
    "---",
  ].join("\n");

const listLineOf = (entry: Entry): string => {
  const files = filesOf(entry);
  return `- ${textOf(entry.name)} (${textOf(entry.source)}, ${textOf(entry.owner)}): ${textOf(entry.description)}${files.length ? ` [files: ${files.join(", ")}]` : ""}`;
};

export const registerSkillTools = (server: McpServer) => {
  server.registerTool(
    "list_skills",
    {
      title: "List Skills",
      description:
        "List the Gleap workspace's skills: Gleap's own (the ticket workflows for coding apps such as fix-ticket, answer-ticket and solve-ticket, and the jobs Gleap's agents run) and the ones the workspace wrote or changed. Where the workspace changed one of Gleap's skills, its version is listed in Gleap's place under the same name. Returns each skill's name, description, version, source (gleap or workspace), owner (coding-app, operator, kai-support or agent) and its extra files. Read one with get_skill. At most 200 skills.",
      inputSchema: ListSkillsArgs.shape,
      annotations: { ...READ, idempotentHint: true },
    },
    async (): Promise<GleapApiResponse> => {
      const fetched = await gleapGetData("/skills/library");
      if ("error" in fetched) return fetched.error;
      const data = isEntry(fetched.data) ? fetched.data : {};
      const skills = "skills" in data && Array.isArray(data.skills) ? data.skills.filter(isEntry) : [];
      const truncated = "truncated" in data && data.truncated === true;
      const lines = skills.length ? skills.map(listLineOf).join("\n") : "This workspace has no skills.";
      return {
        content: [{ type: "text", text: `${lines}${truncated ? "\n(The list stops at 200 skills.)" : ""}` }],
        structuredContent: { skills, truncated },
      };
    },
  );

  server.registerTool(
    "get_skill",
    {
      title: "Get Skill",
      description:
        "Read one skill of the Gleap workspace by its name from list_skills: its SKILL.md (frontmatter and the instructions) and, with file, one of its extra files (a workflow the instructions point to, e.g. workflows/fix-claude-code.md). The workspace's own version wins over Gleap's where it changed one. Follow the instructions for the task they describe. Returns an error when there is no such skill or file.",
      inputSchema: GetSkillArgs.shape,
      annotations: { ...READ, idempotentHint: true },
    },
    async ({ name, file }): Promise<GleapApiResponse> => {
      const fetched = await gleapGetData(`/skills/library/${encodeURIComponent(name)}`, { params: file ? { file } : undefined });
      if ("error" in fetched) return fetched.error;
      const data = isEntry(fetched.data) ? fetched.data : {};
      const skill = "skill" in data && isEntry(data.skill) ? data.skill : null;
      if (!skill) return failure(`Gleap returned no skill called ${name}.`);
      const body = "body" in skill ? textOf(skill.body) : "";
      const read = "file" in data && isEntry(data.file) ? data.file : null;
      const content: Array<{ type: "text"; text: string }> = [{ type: "text", text: `${frontmatterOf(skill)}\n\n${body}\n` }];
      if (read && "text" in read) content.push({ type: "text", text: textOf(read.text) });
      return { content, structuredContent: { skill, file: read } };
    },
  );
};
