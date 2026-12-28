// tell_operator passes a teammate's words to Operator on a ticket (POST /hard-tickets/tickets/{id}/tell) and, with
// giveTicket, gives Operator the ticket first (POST .../assign-agent). The Server answers `ok` wherever the words went, so
// the result has to say whether Operator got them. A customer-facing run never speaks as the team. Drives the real SDK
// server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios, { AxiosError } from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { registerTellOperatorTool } from "./tellOperator.tool.js";
import { runWithCreds } from "../utils/credentials.js";
import { applySessionScopePolicy } from "../utils/sessionScope.js";

const TICKET = "64b0000000000000000000a1";
const CUSTOMER = "64b0000000000000000000d1";
const BASE = `https://gleap-api.invalid/v3/hard-tickets/tickets/${TICKET}`;
const WORDS = "The cause is the expired webhook secret, not the plan limit.";
const OPERATOR = { name: "Operator", kai: true, firstLine: false, paused: false };
const KEPT = "Kept as a note for this ticket. Whoever answers next reads it.";

type Reply = { status?: number; data: unknown };
let sent: Array<{ method: string; path: string; data: unknown }>;
let replies: Record<string, Reply>;

beforeEach(() => {
  sent = [];
  replies = {
    "get ": { data: { agent: null, session: null, mayUseOperator: true } },
    "post /tell": { data: { ok: true, redrafted: false } },
    "post /assign-agent": { data: { agent: OPERATOR } },
    "get /operator-log": { data: { entries: [{ event: "passed_on", text: "Passed on to Kai Support as a note for this ticket." }, { event: "told", text: WORDS }, { event: "passed_on", text: KEPT }] } },
  };
  axios.defaults.adapter = async (config) => {
    const path = `${config.url ?? ""}`.replace(BASE, "");
    const reply = replies[`${config.method} ${path}`];
    if (!reply) throw new Error(`unexpected request ${config.method} ${config.url}`);
    sent.push({ method: `${config.method}`, path, data: config.data ? JSON.parse(`${config.data}`) : undefined });
    const status = reply.status ?? 200;
    const response = { data: reply.data, status, statusText: `${status}`, headers: {}, config };
    if (status >= 400) throw new AxiosError(`status ${status}`, AxiosError.ERR_BAD_REQUEST, config, null, response);
    return response;
  };
});

const call = async (args: Record<string, unknown>, creds: { sessionScope?: string; scopeTicket?: string } = {}): Promise<CallToolResult> => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  applySessionScopePolicy(server);
  registerTellOperatorTool(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1", ...creds }, () => client.callTool({ name: "tell_operator", arguments: args }));
  return CallToolResultSchema.parse(result);
};
const textOf = (result: CallToolResult) => result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");
const writes = () => sent.filter(({ method }) => method !== "get");

describe("tell_operator", () => {
  test("Operator holds the ticket: it gets the words, and the result says so", async () => {
    replies["get "] = { data: { agent: OPERATOR, mayUseOperator: true } };
    const result = await call({ ticketId: TICKET, text: WORDS });
    assert.deepEqual(writes(), [{ method: "post", path: "/tell", data: { text: WORDS } }]);
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent?.reachedOperator, true);
  });

  test("nobody holds the ticket: the words are only a note, and the result says Operator does not work on them", async () => {
    const result = await call({ ticketId: TICKET, text: WORDS });
    assert.deepEqual(writes(), [{ method: "post", path: "/tell", data: { text: WORDS } }]);
    assert.equal(result.structuredContent?.reachedOperator, false);
    assert.match(textOf(result), /Operator does not work on this ticket/);
    assert.ok(textOf(result).includes(KEPT));
    assert.match(textOf(result), /giveTicket/);
  });

  test("another agent holds the ticket: the result names it instead of Operator", async () => {
    replies["get "] = { data: { agent: { name: "Kai Support", kai: true, firstLine: true, paused: false }, mayUseOperator: true } };
    replies["get /operator-log"] = { data: { entries: [{ event: "passed_on", text: "Passed on to Kai Support as a note for this ticket." }] } };
    const result = await call({ ticketId: TICKET, text: WORDS });
    assert.equal(result.structuredContent?.reachedOperator, false);
    assert.match(textOf(result), /Kai Support/);
  });

  test("where the words went cannot be read: the result does not guess", async () => {
    replies["get /operator-log"] = { status: 403, data: { message: "Permission denied" } };
    const result = await call({ ticketId: TICKET, text: WORDS });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent?.reachedOperator, false);
    assert.doesNotMatch(textOf(result), /note/);
  });

  test("Operator is paused on the ticket: the words did not reach it", async () => {
    replies["get "] = { data: { agent: { ...OPERATOR, paused: true }, mayUseOperator: true } };
    const result = await call({ ticketId: TICKET, text: WORDS });
    assert.equal(result.structuredContent?.reachedOperator, false);
  });

  test("giveTicket gives Operator the ticket before the words", async () => {
    const result = await call({ ticketId: TICKET, text: WORDS, giveTicket: true });
    assert.deepEqual(writes(), [
      { method: "post", path: "/assign-agent", data: {} },
      { method: "post", path: "/tell", data: { text: WORDS } },
    ]);
    assert.equal(result.structuredContent?.gaveTicket, true);
    assert.equal(result.structuredContent?.reachedOperator, true);
  });

  test("giveTicket on a ticket Operator holds starts nothing again", async () => {
    replies["get "] = { data: { agent: OPERATOR, mayUseOperator: true } };
    const result = await call({ ticketId: TICKET, text: WORDS, giveTicket: true });
    assert.deepEqual(writes().map(({ path }) => path), ["/tell"]);
    assert.equal(result.structuredContent?.gaveTicket, false);
  });

  test("Gleap refuses the hand-over: the words are not sent", async () => {
    replies["post /assign-agent"] = { status: 409, data: { message: "Operator takes no tickets here." } };
    const result = await call({ ticketId: TICKET, text: WORDS, giveTicket: true });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /Operator takes no tickets here/);
    assert.deepEqual(writes().map(({ path }) => path), ["/assign-agent"]);
  });

  test("the words fail after the hand-over: an error that says Operator has the ticket", async () => {
    replies["post /tell"] = { status: 409, data: { message: "No agent to tell." } };
    const result = await call({ ticketId: TICKET, text: WORDS, giveTicket: true });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /No agent to tell/);
    assert.match(textOf(result), /Operator has the ticket/);
  });

  test("Operator is not shared with the person: refused with the reason, nothing written", async () => {
    replies["get "] = { data: { agent: null, mayUseOperator: false } };
    const result = await call({ ticketId: TICKET, text: WORDS });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /not shared with/);
    assert.deepEqual(writes(), []);
  });

  test("a customer-facing run cannot speak as the team, not even on the ticket it serves", async () => {
    const result = await call({ ticketId: TICKET, text: WORDS }, { sessionScope: CUSTOMER, scopeTicket: TICKET });
    assert.equal(result.isError, true);
    assert.deepEqual(sent, []);
  });

  test("empty words, words over 8000 characters and a malformed ticket id are refused before any call", async () => {
    for (const args of [{ ticketId: TICKET, text: "   " }, { ticketId: TICKET, text: "x".repeat(8001) }, { ticketId: "../x", text: WORDS }]) {
      assert.equal((await call(args)).isError, true);
    }
    assert.deepEqual(sent, []);
  });
});
