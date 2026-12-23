// find_tickets: an exact title and short rows are extras; a call without them asks and answers as it always did.
// Drives the real SDK server over an in-memory transport, the API stubbed.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios, { AxiosError } from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerTicketTools } from "./ticket.tool.js";
import { runWithCreds } from "../utils/credentials.js";
import { isRecord } from "../utils/unknownValues.js";

const API = "https://gleap-api.invalid/v3";
const TICKET = {
  id: "a".repeat(24),
  bugId: 7,
  title: "Refund, please?",
  status: "OPEN",
  priority: "LOW",
  type: "INQUIRY",
  aiSummary: "Asks for a refund.",
  createdAt: "2026-01-05T08:00:00.000Z",
};

let listParams: Record<string, unknown>[];

beforeEach(() => {
  listParams = [];
  axios.defaults.adapter = async (config) => {
    const isList = `${config.url ?? ""}` === `${API}/tickets`;
    if (isList) listParams.push({ ...config.params });
    return { data: isList ? { tickets: [TICKET], count: 1, totalCount: 478 } : [], status: 200, statusText: "OK", headers: {}, config };
  };
});

const find = async (args: Record<string, unknown>) => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerTicketTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1" }, () => client.callTool({ name: "find_tickets", arguments: args }));
  const list = isRecord(result.structuredContent) ? result.structuredContent : {};
  const rows = Array.isArray(list.tickets) ? list.tickets.filter(isRecord) : [];
  return { isError: result.isError === true, list, totalCount: list.totalCount, row: rows[0] ?? {} };
};

describe("find_tickets", () => {
  test("a call without the new fields -> the same request and the full summary", async () => {
    const { row, totalCount } = await find({ status: "OPEN", type: "INQUIRY", tags: ["billing"], limit: 100, createdAtFrom: "2026-01-05T00:00:00.000Z" });
    assert.deepEqual(listParams, [{ skip: 0, limit: 100, status: "OPEN", type: "INQUIRY", tags: ["billing"], "createdAt>": "2026-01-05T00:00:00.000Z" }]);
    assert.equal(totalCount, 478);
    assert.equal(row.aiSummary, "Asks for a refund.");
    assert.ok("dashboardUrl" in row);
  });

  test("a title -> matched whole, a comma in it included", async () => {
    await find({ status: "OPEN", title: "Refund, please?" });
    assert.deepEqual(JSON.parse(`${listParams[0]?.filter}`), { title: "Refund, please?" });
    assert.ok(!("title" in (listParams[0] ?? {})));
  });

  test("compact -> only what names the ticket", async () => {
    const { row, totalCount } = await find({ compact: true });
    assert.deepEqual(row, { id: TICKET.id, bugId: 7, title: "Refund, please?", status: "OPEN", createdAt: TICKET.createdAt });
    assert.equal(totalCount, 478);
  });
});

describe("find_tickets with a tag that finds nothing", () => {
  const searchTag = async ({ tag, project }: { tag: string; project: { status: number; data: unknown } }) => {
    axios.defaults.adapter = async (config) => {
      const url = `${config.url ?? ""}`;
      const answer = url === `${API}/projects/current` ? project : { status: 200, data: url === `${API}/tickets` ? { tickets: [], count: 0, totalCount: 0 } : [] };
      const response = { ...answer, statusText: "", headers: {}, config };
      if (answer.status >= 400) throw new AxiosError("refused", undefined, config, null, response);
      return response;
    };
    return find({ tags: [tag] });
  };
  const project = { status: 200, data: { feedbackTags: [{ label: "users" }, { label: "general_question" }, { label: "billing" }] } };

  test("a misspelled tag -> named with the project's closest one", async () => {
    const { list } = await searchTag({ tag: "general_questions", project });
    assert.equal(list.totalCount, 0);
    assert.deepEqual(list.unknownTags, [{ tag: "general_questions", similar: ["general_question"] }]);
  });

  test("a tag the project has, on no ticket -> the plain empty list", async () => {
    const { list } = await searchTag({ tag: "billing", project });
    assert.ok(!("unknownTags" in list));
  });

  test("the tag list cannot be read -> the search still answers", async () => {
    const { isError, list } = await searchTag({ tag: "general_questions", project: { status: 403, data: {} } });
    assert.equal(isError, false);
    assert.equal(list.totalCount, 0);
  });
});
