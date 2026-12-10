// list_skills and get_skill read the skill library (GET /skills/library, /skills/library/{name}): Gleap's skills and
// the workspace's own, with frontmatter and body. A customer-scoped run reads no skill: the session-scope policy
// refuses both before any call reaches Gleap. Drives the real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { registerSkillTools } from "./skill.tool.js";
import { runWithCreds } from "../utils/credentials.js";
import { applySessionScopePolicy } from "../utils/sessionScope.js";

const API = "https://gleap-api.invalid/v3";
const FIX_TICKET = {
  name: "fix-ticket",
  title: "fix-ticket",
  description: "Fix a Gleap ticket end to end.",
  version: 1,
  source: "gleap",
  owner: "coding-app",
  files: ["workflows/fix-claude-code.md"],
};
const REFUNDS = { name: "refunds", title: "Refunds", description: "Refunds for customers", version: 3, source: "workspace", owner: "kai-support", files: [] };

let sent: Array<{ url: string; params: Record<string, unknown> }>;

beforeEach(() => {
  sent = [];
  axios.defaults.adapter = async (config) => {
    const url = `${config.url ?? ""}`;
    const params: Record<string, unknown> = { ...config.params };
    sent.push({ url, params });
    let data: unknown;
    if (url === `${API}/skills/library`) data = { skills: [FIX_TICKET, REFUNDS], truncated: false };
    else if (url === `${API}/skills/library/fix-ticket`)
      data = {
        skill: { ...FIX_TICKET, body: "# Fix a Gleap ticket\n\nRead the workflow." },
        file: params.file ? { path: params.file, text: "# Gleap ticket workflow — Claude Code\n" } : null,
      };
    else throw new Error(`unexpected request ${config.method} ${url}`);
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
});

const call = async (name: string, args: Record<string, unknown>, sessionScope?: string): Promise<CallToolResult> => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  applySessionScopePolicy(server);
  registerSkillTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1", sessionScope }, () => client.callTool({ name, arguments: args }));
  return CallToolResultSchema.parse(result);
};
const textOf = (result: CallToolResult) => result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");

describe("list_skills", () => {
  test("lists every skill with its name, source and description", async () => {
    const result = await call("list_skills", {});
    assert.equal(result.isError, undefined);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, `${API}/skills/library`);
    assert.match(textOf(result), /fix-ticket/);
    assert.match(textOf(result), /refunds/);
    assert.deepEqual(result.structuredContent?.skills, [FIX_TICKET, REFUNDS]);
  });
});

describe("get_skill", () => {
  test("returns the frontmatter and the body, and one file when asked for", async () => {
    const skill = await call("get_skill", { name: "fix-ticket" });
    assert.equal(skill.isError, undefined);
    assert.match(textOf(skill), /# Fix a Gleap ticket/);
    assert.equal(sent[0].params.file, undefined);
    const file = await call("get_skill", { name: "fix-ticket", file: "workflows/fix-claude-code.md" });
    assert.equal(sent[1].params.file, "workflows/fix-claude-code.md");
    assert.match(textOf(file), /# Gleap ticket workflow — Claude Code/);
  });

  test("a malformed name is refused before any call", async () => {
    const result = await call("get_skill", { name: "../tickets" });
    assert.equal(result.isError, true);
    assert.equal(sent.length, 0);
  });
});

describe("a customer-scoped run reads no skill", () => {
  for (const [name, args] of [
    ["list_skills", {}],
    ["get_skill", { name: "fix-ticket" }],
  ] as const) {
    test(`${name} is refused and nothing reaches Gleap`, async () => {
      const result = await call(name, args, "64f0c0ffee0000000000c0de");
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent?.sessionScope, true);
      assert.equal(sent.length, 0);
    });
  }
});
