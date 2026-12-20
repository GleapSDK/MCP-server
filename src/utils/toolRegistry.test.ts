import assert from "node:assert/strict";
import { test } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { recordRegisteredTools } from "./toolRegistry.js";

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

test("records the tools registered after the call, with their input and a handler that runs them", async () => {
  const server = new McpServer({ name: "registry-test", version: "0.0.0" });
  server.registerTool("before", { description: "Registered before the recording." }, async () => text("before"));
  const tools = recordRegisteredTools(server);
  server.registerTool("greet", { description: "Greets.", inputSchema: { name: z.string() } }, async ({ name }) => text(`Hello ${name}`));
  server.registerTool("ping", { description: "Takes no input." }, async () => text("pong"));

  assert.deepEqual([...tools.keys()], ["greet", "ping"]);
  assert.deepEqual(Object.keys(tools.get("greet")?.inputSchema ?? {}), ["name"]);
  assert.deepEqual(await tools.get("greet")?.handler({ name: "Ada" }, {}), text("Hello Ada"));
  assert.deepEqual(tools.get("ping")?.inputSchema, {});
  assert.deepEqual(await tools.get("ping")?.handler({}, {}), text("pong"));
});
