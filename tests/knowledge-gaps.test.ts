// get_knowledge_gaps answers with two lists: the ranked suggestions of Knowledge > Overview in Gleap and, as before,
// the single questions Kai Support could not answer. A caller who may not read the Overview, or an API that does not
// have it yet, still gets the questions. Drives the real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, mock, test } from "node:test";
import axios, { AxiosError } from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerToolboxTools } from "../src/tools/toolbox.tool.js";
import { runWithCreds } from "../src/utils/credentials.js";

type Sent = { method: string; url: string; params: Record<string, unknown> };

const API = "https://gleap-api.invalid/v3";
const GAPS = `${API}/contentsuggestions`;
const OVERVIEW = `${API}/knowledgeoverview/suggestions`;
const PROJECT = "64f0c0ffee00000000000001";
const TICKETS = Array.from({ length: 8 }, (_, index) => `64f0c0ffee0000000000010${index}`);

const gap = {
  _id: "64f0c0ffee00000000000201",
  kind: "snippet",
  proposedQuestion: "Can I export my data?",
  proposedAnswer: "Yes, under Settings.",
  aiOutcome: "no_answer",
  supportCount: 4,
  topic: "Data",
};

const fixArticles = {
  id: "64f0c0ffee00000000000301",
  kind: "fix_articles",
  title: "Update 14 help articles",
  reason: "Your team corrected Kai Support.",
  topic: null,
  effect: { type: "gain", conversationsPerWeek: 69 },
  evidenceTicketIds: TICKETS,
  createdAt: "2026-12-07T06:00:00.000Z",
};

const conflict = {
  id: "64f0c0ffee00000000000302",
  kind: "fix_source",
  title: "Two sources disagree on refunds",
  reason: "Kai Support used both.",
  topic: { id: "64f0c0ffee00000000000401", name: "Refunds" },
  effect: { type: "risk", answers: 12 },
  evidenceTicketIds: [TICKETS[0]],
  contentSuggestionId: gap._id,
  conflict: {
    a: { id: "a1", type: "article", title: "Refund policy", url: "https://help.acme.test/refunds", excerpt: "Refunds within 14 days." },
    b: { id: "b1", type: "snippet", title: "Refunds", excerpt: `Refunds within 30 days. ${"x".repeat(400)}` },
  },
  createdAt: "2026-12-07T06:00:00.000Z",
};

let sent: Sent[];
let overview: unknown;
let failing: Record<string, number>;
let overviewHangs: boolean;

beforeEach(() => {
  sent = [];
  overview = { items: [fixArticles, conflict], openCount: 2, setAside: [] };
  failing = {};
  overviewHangs = false;
  axios.defaults.adapter = async (config) => {
    const method = `${config.method ?? "get"}`;
    const url = `${config.url ?? ""}`;
    sent.push({ method, url, params: { ...config.params } });
    const status = failing[url];
    if (status) {
      const response = { data: { message: "Permission denied" }, status, statusText: "Error", headers: {}, config };
      throw new AxiosError("Request failed", "ERR_BAD_REQUEST", config, null, response);
    }
    if (url === GAPS) return { data: { suggestions: [gap], pendingCount: 31 }, status: 200, statusText: "OK", headers: {}, config };
    if (url === OVERVIEW && overviewHangs) return new Promise(() => {});
    if (url === OVERVIEW) return { data: overview, status: 200, statusText: "OK", headers: {}, config };
    throw new Error(`unexpected request ${method} ${url}`);
  };
});

const call = async (args: Record<string, unknown> = {}) => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerToolboxTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: PROJECT }, () => client.callTool({ name: "get_knowledge_gaps", arguments: args }));
  const structured: Record<string, unknown> = Object(result.structuredContent);
  return { isError: result.isError === true, structured };
};

const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : []);

describe("get_knowledge_gaps reads the Overview's suggestions and the single questions", () => {
  test("two reads, nothing written", async () => {
    await call({ limit: 5 });
    assert.deepEqual(
      sent.map((request) => `${request.method} ${request.url}`).sort(),
      [`get ${GAPS}`, `get ${OVERVIEW}`],
    );
    assert.deepEqual(sent.find((request) => request.url === GAPS)?.params, { status: "pending", limit: 5, skip: 0 });
  });

  test("the questions stay as they were", async () => {
    const { isError, structured } = await call();
    assert.equal(isError, false);
    assert.deepEqual(structured.results, [
      {
        id: gap._id,
        kind: "snippet",
        question: "Can I export my data?",
        proposedAnswer: "Yes, under Settings.",
        kaiOutcome: "no_answer",
        askedTimes: 4,
        topic: "Data",
        article: null,
        change: null,
      },
    ]);
    assert.equal(structured.count, 1);
    assert.equal(structured.pending, 31);
    assert.equal(structured.type, "knowledge_gap_list");
  });

  test("the suggestions come in the Overview's order, each with its effect and at most 5 tickets", async () => {
    const { structured } = await call();
    assert.deepEqual(listOf(structured.suggestions)[0], {
      id: fixArticles.id,
      kind: "fix_articles",
      title: "Update 14 help articles",
      reason: "Your team corrected Kai Support.",
      topic: null,
      effect: { type: "gain", conversationsPerWeek: 69 },
      ticketIds: TICKETS.slice(0, 5),
    });
    assert.equal(structured.suggestionsOpen, 2);
  });

  test("two sources that disagree -> both sides with a short excerpt, and the question it belongs to", async () => {
    const { structured } = await call();
    const row = listOf(structured.suggestions)[1];
    assert.equal(row.topic, "Refunds");
    assert.deepEqual(row.effect, { type: "risk", answers: 12 });
    assert.equal(row.contentSuggestionId, gap._id);
    const sides = Object(row.conflict);
    assert.deepEqual(sides.a, { type: "article", title: "Refund policy", excerpt: "Refunds within 14 days." });
    assert.equal(sides.b.title, "Refunds");
    assert.equal(sides.b.excerpt.length, 300);
  });

  test("the page that holds the suggestions is linked", async () => {
    const { structured } = await call();
    assert.equal(structured.suggestionsUrl, `https://app.gleap.io/projects/${PROJECT}/aiteam/knowledge?tab=todo`);
  });

  test("more than 20 suggestions -> the first 20", async () => {
    overview = { items: Array.from({ length: 25 }, (_, index) => ({ ...fixArticles, id: `s${index}` })), openCount: 25, setAside: [] };
    const { structured } = await call();
    const rows = listOf(structured.suggestions);
    assert.equal(rows.length, 20);
    assert.equal(rows[19].id, "s19");
    assert.equal(structured.suggestionsOpen, 25);
  });

  test("the caller may not read the Overview -> the questions, no suggestions, and why", async () => {
    failing = { [OVERVIEW]: 403 };
    const { isError, structured } = await call();
    assert.equal(isError, false);
    assert.equal(listOf(structured.results).length, 1);
    assert.deepEqual(structured.suggestions, []);
    assert.match(`${structured.suggestionsUnavailable}`, /manage/i);
  });

  test("the Overview does not answer -> the questions still go out after a short wait, no suggestions", { timeout: 5_000 }, async () => {
    overviewHangs = true;
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const answer = call();
      for (let waited = 0; waited < 10_000; waited += 500) {
        await new Promise((resolve) => setImmediate(resolve));
        mock.timers.tick(500);
      }
      const { isError, structured } = await answer;
      assert.equal(isError, false);
      assert.equal(listOf(structured.results).length, 1);
      assert.deepEqual(structured.suggestions, []);
      assert.equal(typeof structured.suggestionsUnavailable, "string");
    } finally {
      mock.timers.reset();
    }
  });

  test("an API without the Overview -> the questions, no suggestions", async () => {
    failing = { [OVERVIEW]: 404 };
    const { isError, structured } = await call();
    assert.equal(isError, false);
    assert.equal(listOf(structured.results).length, 1);
    assert.deepEqual(structured.suggestions, []);
    assert.equal(typeof structured.suggestionsUnavailable, "string");
  });

  test("the Overview answers with something else -> no suggestions, never a crash", async () => {
    overview = "not a list";
    const { isError, structured } = await call();
    assert.equal(isError, false);
    assert.deepEqual(structured.suggestions, []);
  });

  test("the questions cannot be read -> the API's error", async () => {
    failing = { [GAPS]: 403 };
    const { isError } = await call();
    assert.equal(isError, true);
  });
});
