import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ZodRawShape } from "zod";

/**
 * The tools a server registers from here on, as they run: with every wrapper
 * applied AFTER this call (the personal-data mode, the session-scope policy),
 * and without the ones applied before it (redaction, session signals, the
 * project choice), which the calling tool already runs through itself.
 * `coding_task` calls the coding tools through it (tools/codingTask.tool.ts).
 */

type ToolHandler = (args: Record<string, unknown>, extra: unknown) => unknown;
export type RegisteredTool = { inputSchema: ZodRawShape; handler: ToolHandler };
export type ToolRegistry = ReadonlyMap<string, RegisteredTool>;

/** Records each tool registered on `server` after this call. */
export const recordRegisteredTools = (server: McpServer): ToolRegistry => {
  const tools = new Map<string, RegisteredTool>();
  const registerTool = server.registerTool.bind(server);
  const recording: typeof server.registerTool = (name, meta, handler) => {
    // The SDK calls a handler with (args, extra) only when its tool has an input schema.
    const call = handler as unknown as (...handlerArgs: unknown[]) => unknown;
    const inputSchema = meta.inputSchema as ZodRawShape | undefined;
    tools.set(name, { inputSchema: inputSchema ?? {}, handler: (args, extra) => (inputSchema ? call(args, extra) : call(extra)) });
    return registerTool(name, meta, handler);
  };
  Object.assign(server, { registerTool: recording });
  return tools;
};
