import { z } from "zod";

export const ListSkillsArgs = z.object({});

export const GetSkillArgs = z.object({
  name: z
    .string()
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "A skill name is lower case words joined by hyphens, as list_skills shows it.")
    .describe("The skill's name exactly as list_skills shows it, e.g. fix-ticket."),
  file: z
    .string()
    .max(200)
    .regex(/^[A-Za-z0-9_-][A-Za-z0-9_./-]*$/, "A file path from the skill's files list, e.g. workflows/fix-claude-code.md.")
    .optional()
    .describe("One of the skill's files to read as well, a path from its files list (e.g. workflows/fix-claude-code.md). Leave out for the SKILL.md alone."),
});
