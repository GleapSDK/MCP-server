import { z } from "zod";
import { SESSION_ID } from "./session.schema.js";

export const ListTicketToolsArgs = z.object({
  sessionId: SESSION_ID,
  tool: z
    .string()
    .max(64)
    .optional()
    .describe("One tool's name from the list, to see its whole description and input schema. Leave out to list all tools."),
});

export const CallTicketToolArgs = z.object({
  sessionId: SESSION_ID,
  tool: z
    .string()
    .max(64)
    .regex(/^[A-Za-z][A-Za-z0-9_.-]*$/, "A tool name as list_ticket_tools shows it, e.g. billing_request_change.")
    .describe("The ticket tool to call, by its name from list_ticket_tools (e.g. billing_lookup, billing_request_change)."),
  input: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("The tool's arguments, as its inputSchema in list_ticket_tools describes them. Leave out for a tool without arguments."),
});
