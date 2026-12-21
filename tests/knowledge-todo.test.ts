// save_knowledge_answers and dismiss_knowledge_gaps: an AI outside Gleap saves the right answers it planned with a
// teammate, and dismisses what needs none, on the Knowledge to dos, with the same effect as "Add answer" and "Dismiss"
// in Gleap. Each skipped conversation says why and what to do instead. Drives the real SDK server over an in-memory
// transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios, { AxiosError } from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerKnowledgeTodoTools } from "../src/tools/knowledgeTodo.tool.js";
import { runWithCreds } from "../src/utils/credentials.js";

type Sent = { method: string; url: string; body: unknown };

const API = "https://gleap-api.invalid/v3";
const ANSWERS = `${API}/knowledgeoverview/fixes/answers`;
const DISMISS = `${API}/knowledgeoverview/fixes/dismiss`;
const PROJECT = "64f0c0ffee00000000000001";
const [SAVED, DRAFTED, ANSWERED] = ["64f0c0ffee00000000000101", "64f0c0ffee00000000000102", "64f0c0ffee00000000000103"];
const RIGHT = "Open the app, tap the Inbox title at the top and pick the board.";

let sent: Sent[];
let replies: Record<string, unknown>;
let failing: Record<string, number>;

beforeEach(() => {
  sent = [];
  failing = {};
  replies = {
    [ANSWERS]: {
      results: [
        { ticketId: SAVED, status: "saved", snippetId: "64f0c0ffee00000000000901" },
        { ticketId: DRAFTED, status: "skipped", skip: "has_draft" },
        { ticketId: ANSWERED, status: "skipped", skip: "already_answered" },
      ],
      saved: 1,
      changed: 0,
      skipped: 2,
      left: 0,
    },
    [DISMISS]: { gaps: 1, conversations: 1, notFound: [ANSWERED], gapsNotFound: ["ticket record lookups"], skipped: [], left: 0 },
  };
  axios.defaults.adapter = async (config) => {
    const method = `${config.method ?? "get"}`;
    const url = `${config.url ?? ""}`;
    sent.push({ method, url, body: typeof config.data === "string" ? JSON.parse(config.data) : config.data });
    const status = failing[url];
    if (status) {
      const response = { data: { message: "Permission denied" }, status, statusText: "Error", headers: {}, config };
      throw new AxiosError("Request failed", "ERR_BAD_REQUEST", config, null, response);
    }
    if (url in replies) return { data: replies[url], status: 200, statusText: "OK", headers: {}, config };
    throw new Error(`unexpected request ${method} ${url}`);
  };
});

const call = async (name: string, args: Record<string, unknown>) => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerKnowledgeTodoTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: PROJECT }, () => client.callTool({ name, arguments: args }));
  const structured: Record<string, unknown> = Object(result.structuredContent);
  const text = (Array.isArray(result.content) ? result.content : []).map((item) => (item?.type === "text" ? `${item.text}` : "")).join("\n");
  return { isError: result.isError === true, structured, text };
};

const rowsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : []);

describe("save_knowledge_answers saves the planned right answers on the Knowledge to dos", () => {
  test("one write with the answers as given; replace only when asked", async () => {
    await call("save_knowledge_answers", { answers: [{ ticketId: SAVED, answer: RIGHT }] });
    assert.deepEqual(sent, [{ method: "post", url: ANSWERS, body: { answers: [{ ticketId: SAVED, answer: RIGHT }] } }]);

    sent = [];
    await call("save_knowledge_answers", { answers: [{ ticketId: SAVED, answer: RIGHT }], replace: true });
    assert.deepEqual(sent[0]?.body, { answers: [{ ticketId: SAVED, answer: RIGHT }], replace: true });
  });

  test("the counts, and every conversation with what happened; a skipped one says why and what to do", async () => {
    const { isError, structured } = await call("save_knowledge_answers", {
      answers: [SAVED, DRAFTED, ANSWERED].map((ticketId) => ({ ticketId, answer: RIGHT })),
    });
    assert.equal(isError, false);
    assert.deepEqual([structured.saved, structured.changed, structured.skipped, structured.left], [1, 0, 2, 0]);
    const rows = rowsOf(structured.results);
    assert.deepEqual(
      rows.map((row) => [row.ticketId, row.status, row.skip ?? null]),
      [
        [SAVED, "saved", null],
        [DRAFTED, "skipped", "has_draft"],
        [ANSWERED, "skipped", "already_answered"],
      ],
    );
    assert.equal(rows[0]?.snippetId, "64f0c0ffee00000000000901");
    assert.match(`${rows[1]?.why}`, /draft/i);
    assert.match(`${rows[2]?.why}`, /replace/);
  });

  test("more than 20 answers, or a conversation that is not a ticket id, is refused before Gleap is called", async () => {
    const many = Array.from({ length: 21 }, (_, index) => ({ ticketId: `64f0c0ffee000000000002${`${index}`.padStart(2, "0")}`, answer: RIGHT }));
    assert.equal((await call("save_knowledge_answers", { answers: many })).isError, true);
    assert.equal((await call("save_knowledge_answers", { answers: [{ ticketId: "boards-on-iphone", answer: RIGHT }] })).isError, true);
    assert.equal((await call("save_knowledge_answers", { answers: [] })).isError, true);
    assert.deepEqual(sent, []);
  });

  test("a person who may not manage knowledge gets an error that says so", async () => {
    failing[ANSWERS] = 403;
    const { isError, text } = await call("save_knowledge_answers", { answers: [{ ticketId: SAVED, answer: RIGHT }] });
    assert.equal(isError, true);
    assert.match(text, /Permission denied/);
  });
});

describe("a ticket id with the \"#\" Gleap shows before it", () => {
  test("goes to Gleap without the \"#\", for saving and for dismissing", async () => {
    await call("save_knowledge_answers", { answers: [{ ticketId: `#${SAVED}`, answer: RIGHT }] });
    await call("dismiss_knowledge_gaps", { conversations: [`#${ANSWERED}`] });
    const [saveBody, dismissBody] = sent.map((request) => Object(request.body));
    assert.equal(saveBody.answers?.[0]?.ticketId, SAVED);
    assert.deepEqual(dismissBody.conversations, [ANSWERED]);
  });
});

describe("save_knowledge_answers passes on only short texts from Gleap", () => {
  test("a row whose id or status is not a string keeps neither", async () => {
    replies[ANSWERS] = { results: [{ ticketId: { _id: SAVED, secret: "a whole document" }, status: ["saved"] }], saved: 1, changed: 0, skipped: 0, left: 0 };
    const { structured } = await call("save_knowledge_answers", { answers: [{ ticketId: SAVED, answer: RIGHT }] });
    const [row] = rowsOf(structured.results);
    assert.equal(row?.ticketId, null);
    assert.equal(row?.status, null);
  });

  test("never more rows than one call can save", async () => {
    const rows = Array.from({ length: 60 }, (_, index) => ({ ticketId: `64f0c0ffee000000000002${`${index}`.padStart(2, "0")}`, status: "saved" }));
    replies[ANSWERS] = { results: rows, saved: 60, changed: 0, skipped: 0, left: 0 };
    const { structured } = await call("save_knowledge_answers", { answers: [{ ticketId: SAVED, answer: RIGHT }] });
    assert.equal(rowsOf(structured.results).length, 20);
  });
});

describe("dismiss_knowledge_gaps passes on only short texts from Gleap", () => {
  test("the lists in its result keep strings only, each clipped, at most as many as the call could name", async () => {
    replies[DISMISS] = {
      gaps: 0,
      conversations: 0,
      notFound: [ANSWERED, { _id: ANSWERED, secret: "a whole document" }],
      gapsNotFound: ["x".repeat(500), 42],
      skipped: Array.from({ length: 200 }, (_, index) => `skipped ${index}`),
      left: 0,
    };
    const { structured } = await call("dismiss_knowledge_gaps", { conversations: [ANSWERED] });
    assert.deepEqual(structured.notFound, [ANSWERED]);
    const gapsNotFound = Array.isArray(structured.gapsNotFound) ? structured.gapsNotFound : [];
    assert.equal(gapsNotFound.length, 1);
    assert.ok(`${gapsNotFound[0]}`.length <= 300);
    assert.ok(Array.isArray(structured.skipped) && structured.skipped.length <= 70);
  });
});

describe("the knowledge to do tools tell clients what they change", () => {
  test("saving can overwrite a teammate's answer (replace), so it is marked destructive; dismissing is not", async () => {
    const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
    registerKnowledgeTodoTools(server);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const { tools } = await client.listTools();
    const hintOf = (name: string) => tools.find((tool) => tool.name === name)?.annotations?.destructiveHint;
    assert.equal(hintOf("save_knowledge_answers"), true);
    assert.equal(hintOf("dismiss_knowledge_gaps"), false);
  });
});

describe("dismiss_knowledge_gaps takes what needs no answer off the Knowledge to dos", () => {
  test("conversations and gaps in one write; what was not found is named", async () => {
    const { isError, structured } = await call("dismiss_knowledge_gaps", {
      conversations: [SAVED, ANSWERED],
      gaps: [{ reason: "customer_data", need: "ticket records" }],
    });
    assert.equal(isError, false);
    assert.deepEqual(sent, [
      { method: "post", url: DISMISS, body: { conversations: [SAVED, ANSWERED], gaps: [{ reason: "customer_data", need: "ticket records" }] } },
    ]);
    assert.deepEqual([structured.gaps, structured.conversations, structured.notFound], [1, 1, [ANSWERED]]);
    assert.deepEqual(structured.gapsNotFound, ["ticket record lookups"]);
  });

  test("with nothing to dismiss, or a gap of another to do, nothing is sent", async () => {
    assert.equal((await call("dismiss_knowledge_gaps", {})).isError, true);
    assert.equal((await call("dismiss_knowledge_gaps", { gaps: [{ reason: "missing_answer", need: "refunds" }] })).isError, true);
    assert.deepEqual(sent, []);
  });
});
