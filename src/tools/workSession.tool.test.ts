// The tools Operator uses on nearly every ticket are in Claude Code's prompt from the start. Any other one costs a tool
// search, a model round of its own. Drives the real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { test } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { registerMessageTools } from "./message.tool.js";
import { registerTicketToolTools } from "./ticketTools.tool.js";
import { keepWorkSessionToolsLoaded, registerWorkSessionTools } from "./workSession.tool.js";

test("a work session has the ticket's messages and the ticket tools loaded from the start, and little else", async () => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerMessageTools(server);
  registerTicketToolTools(server);
  registerWorkSessionTools(server, "64b0000000000000000000c1");
  keepWorkSessionToolsLoaded(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const { tools } = await client.request({ method: "tools/list" }, ListToolsResultSchema.passthrough());
  const loaded = tools.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] === true).map(({ name }) => name);
  assert.deepEqual(loaded.sort(), ["answer_teammate", "ask_human", "call_ticket_tool", "draft_reply_to_composer", "get_ticket_messages", "list_ticket_tools", "reply_to_customer", "tell_team"]);
});
