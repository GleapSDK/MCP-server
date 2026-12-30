// list_ticket_tools and call_ticket_tool reach Operator's ticket tools (billing, shop) for the coding session's ticket
// (GET /gleapcode/sessions/{id}/ticket-tools, POST .../ticket-tools/{tool}). Gleap decides each call by the
// workspace's rules: this server only passes the call on and shows the three outcomes (ran, refused, waits for a
// teammate's approval). A customer-scoped run reaches none of it. Drives the real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { registerTicketToolTools } from "./ticketTools.tool.js";
import { runWithCreds } from "../utils/credentials.js";
import { applyAgentSessionSignals } from "../utils/agentSession.js";
import { applySessionScopePolicy } from "../utils/sessionScope.js";

const API = "https://gleap-api.invalid/v3";
const SESSION = "64b0000000000000000000c1";
const REFUND = { action: "refund", invoiceId: "in_1", reason: "Charged twice for May." };
const NEXT = "Nothing ran yet: this waits for a teammate to approve it in Gleap. Call answer_ticket_card with this ticketId to see where it stands.";

let sent: Array<{ method: string; url: string; data: unknown; headers: Record<string, unknown> }>;
let answer: unknown;

beforeEach(() => {
  sent = [];
  answer = {};
  axios.defaults.adapter = async (config) => {
    const url = `${config.url ?? ""}`;
    sent.push({ method: `${config.method}`, url, data: config.data ? JSON.parse(`${config.data}`) : undefined, headers: { ...config.headers } });
    if (!url.startsWith(`${API}/gleapcode/sessions/`)) throw new Error(`unexpected request ${config.method} ${url}`);
    return { data: answer, status: 200, statusText: "OK", headers: {}, config };
  };
});

const call = async (name: string, args: Record<string, unknown>, creds: { sessionScope?: string; agentSessionId?: string } = {}): Promise<CallToolResult> => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  applyAgentSessionSignals(server);
  applySessionScopePolicy(server);
  registerTicketToolTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1", ...creds }, () => client.callTool({ name, arguments: args }));
  return CallToolResultSchema.parse(result);
};
const textOf = (result: CallToolResult) => result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");

describe("list_ticket_tools", () => {
  test("lists the session's ticket tools with their arguments", async () => {
    answer = {
      sessionId: SESSION,
      ticketId: "t1",
      tools: [{ name: "billing_request_change", description: "Ask a teammate to approve a billing change.", inputSchema: { type: "object", properties: { action: { type: "string" } } } }],
    };
    const result = await call("list_ticket_tools", { sessionId: SESSION });
    assert.equal(result.isError, undefined);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].method, "get");
    assert.equal(sent[0].url, `${API}/gleapcode/sessions/${SESSION}/ticket-tools`);
    assert.match(textOf(result), /billing_request_change/);
    assert.match(textOf(result), /Ask a teammate to approve a billing change/);
    assert.match(JSON.stringify(result.structuredContent?.tools), /"name":"billing_request_change"/);
  });

  test("a list too long to read whole is names alone, and a search shows the tools that fit with their input", async () => {
    const inputSchema = { type: "object", properties: { type: { type: "string" } } };
    const others = Array.from({ length: 150 }, (_, index) => ({ name: `get_thing_${index}`, description: "Reads one thing of the workspace. ".repeat(8), inputSchema }));
    answer = { sessionId: SESSION, ticketId: null, tools: [...others, { name: "create_outbound_draft", description: "Create a banner or tour as a draft.", inputSchema, asksFirst: true }] };
    const all = await call("list_ticket_tools", { sessionId: SESSION });
    assert.ok(JSON.stringify(all).length < 10_000);
    assert.match(textOf(all), /get_thing_149, create_outbound_draft\*/);
    const found = await call("list_ticket_tools", { sessionId: SESSION, search: "a banner" });
    assert.match(textOf(found), /^- create_outbound_draft.*\n {2}input: /);
    assert.doesNotMatch(textOf(found), /get_thing/);
  });

  test("a search with more matches than it shows names the others", async () => {
    const inputSchema = { type: "object", properties: {} };
    const statistics = Array.from({ length: 6 }, (_, index) => ({ name: `get_statistics_${index}`, description: "Numbers for a chart.", inputSchema }));
    answer = { sessionId: SESSION, ticketId: null, tools: [...statistics, { name: "show_report_card", description: "Draw a chart in the chat.", inputSchema }] };
    const found = await call("list_ticket_tools", { sessionId: SESSION, search: "chart" });
    assert.match(textOf(found), /^Also matching, by name alone: get_statistics_5, show_report_card\./);
    assert.match(JSON.stringify(found.structuredContent), /show_report_card/);
  });

  test("without a session id it uses the session the connection names, and asks for one when there is none", async () => {
    answer = { sessionId: SESSION, ticketId: "t1", tools: [] };
    await call("list_ticket_tools", {}, { agentSessionId: SESSION });
    assert.equal(sent[0].url, `${API}/gleapcode/sessions/${SESSION}/ticket-tools`);
    sent = [];
    const result = await call("list_ticket_tools", {});
    assert.equal(result.isError, true);
    assert.match(textOf(result), /sessionId/);
    assert.equal(sent.length, 0);
  });
});

describe("call_ticket_tool", () => {
  test("passes the call to Gleap as it is: the tool and its input, with the session", async () => {
    answer = { sessionId: SESSION, ticketId: "t1", tool: "billing_request_change", outcome: "waits_for_approval", summary: "Refund $49.00 of INV-0042 in Stripe", next: NEXT, result: {} };
    await call("call_ticket_tool", { sessionId: SESSION, tool: "billing_request_change", input: REFUND });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].method, "post");
    assert.equal(sent[0].url, `${API}/gleapcode/sessions/${SESSION}/ticket-tools/billing_request_change`);
    assert.deepEqual(sent[0].data, { input: REFUND });
    assert.equal(sent[0].headers["X-Gleap-Session-Id"], SESSION);
  });

  test("a call that waits for a teammate's approval says so, what waits, and how the agent learns the answer", async () => {
    answer = { sessionId: SESSION, ticketId: "t1", tool: "billing_request_change", outcome: "waits_for_approval", summary: "Refund $49.00 of INV-0042 in Stripe", next: NEXT, result: {} };
    const result = await call("call_ticket_tool", { sessionId: SESSION, tool: "billing_request_change", input: REFUND });
    assert.equal(result.isError, undefined);
    assert.match(textOf(result), /waits for a teammate's approval/i);
    assert.match(textOf(result), /Refund \$49\.00 of INV-0042/);
    assert.ok(textOf(result).includes(NEXT));
    assert.equal(result.structuredContent?.outcome, "waits_for_approval");
  });

  test("a call the rules refuse is an error with Gleap's reason, and says not to retry", async () => {
    answer = { sessionId: SESSION, ticketId: "t1", tool: "billing_request_change", outcome: "refused", reason: "This tool is passed on when a customer asks.", result: {} };
    const result = await call("call_ticket_tool", { sessionId: SESSION, tool: "billing_request_change", input: REFUND });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /This tool is passed on when a customer asks\./);
    assert.match(textOf(result), /do not retry/i);
  });

  test("a call that ran returns its result", async () => {
    answer = { sessionId: SESSION, ticketId: "t1", tool: "billing_lookup", outcome: "ran", result: { invoices: [{ number: "INV-0042" }] } };
    const result = await call("call_ticket_tool", { sessionId: SESSION, tool: "billing_lookup", input: { what: "invoices" } });
    assert.equal(result.isError, undefined);
    assert.match(textOf(result), /INV-0042/);
  });

  test("a customer-scoped run reaches no ticket tool: refused before any call", async () => {
    const result = await call("call_ticket_tool", { sessionId: SESSION, tool: "billing_request_change", input: REFUND }, { sessionScope: "64b0000000000000000000d1" });
    assert.equal(result.isError, true);
    assert.equal(sent.length, 0);
    const listed = await call("list_ticket_tools", { sessionId: SESSION }, { sessionScope: "64b0000000000000000000d1" });
    assert.equal(listed.isError, true);
    assert.equal(sent.length, 0);
  });

  test("a tool name that is no tool name is refused here", async () => {
    const result = await call("call_ticket_tool", { sessionId: SESSION, tool: "../../tickets", input: {} });
    assert.equal(result.isError, true);
    assert.equal(sent.length, 0);
  });
});
