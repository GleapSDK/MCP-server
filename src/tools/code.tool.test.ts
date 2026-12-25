// ask_code (POST /code/ask) has the workspace's repositories loaded and read before it answers: that takes a minute or two.
import assert from "node:assert/strict";
import { test } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerCodeTools } from "./code.tool.js";
import { runWithCreds } from "../utils/credentials.js";

test("a question about the code waits as long as an answer takes, and is asked once", async () => {
  const sent: Array<{ url?: string; body: unknown; timeout: number }> = [];
  axios.defaults.adapter = async (config) => {
    sent.push({ url: config.url, body: JSON.parse(`${config.data}`), timeout: config.timeout ?? 0 });
    return { data: { answer: "Computers first." }, status: 200, statusText: "OK", headers: {}, config };
  };
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerCodeTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1" }, () =>
    client.callTool({ name: "ask_code", arguments: { question: "Who works first?" } }),
  );

  assert.match(JSON.stringify(result.content), /Computers first\./);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].url, sent[0].body], ["https://gleap-api.invalid/v3/code/ask", { question: "Who works first?" }]);
  assert.ok(sent[0].timeout >= 180_000, `waited ${sent[0].timeout} ms`);
});
