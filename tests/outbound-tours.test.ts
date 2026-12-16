// Product tours through create_outbound_draft / update_outbound_content against a stubbed Gleap API.
// Classic tours (POST /engagement/product-tours) get the dashboard's "Blank product tour" defaults and a sender;
// co-browse tours (POST /engagement/cobrowse, where the Server makes the voice clips) take voice, glow, unmute
// popup, joined indicator and sender. Settings of the other kind of tour are refused before anything is sent.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerOutboundContentTools } from "../src/tools/outbound-content.tool.js";
import { runWithCreds } from "../src/utils/credentials.js";

type Sent = { method: string; url: string; body: Record<string, unknown>; timeout: number };

const API = "https://gleap-api.invalid/v3";
const TOUR_ID = "6b2000000000000000000001";
const SENDER = "6b16ef0424cd8cd315c8c37b";
const STEPS = [
  { kind: "post", message: { en: "Welcome to the inbox." } },
  { kind: "pointer", selector: "#filters", message: { en: "Filter your conversations here." } },
];

let sent: Sent[];
let stored: Record<string, unknown> | null;
let failWrites: boolean;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const configOf = (body: Record<string, unknown>) => (isRecord(body.config) ? body.config : {});

beforeEach(() => {
  sent = [];
  stored = {};
  failWrites = false;
  axios.defaults.adapter = async (config) => {
    const method = `${config.method ?? "get"}`;
    const url = `${config.url ?? ""}`;
    const parsed: unknown = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    const body = isRecord(parsed) ? parsed : {};
    sent.push({ method, url, body, timeout: config.timeout ?? 0 });
    const reply = (data: unknown) => ({ data, status: 200, statusText: "OK", headers: {}, config });
    if (failWrites && method !== "get") {
      throw Object.assign(new Error("timeout of 15000ms exceeded"), { code: "ECONNABORTED", isAxiosError: true, config, request: {} });
    }
    if (method === "post") {
      stored = { ...body, _id: TOUR_ID, type: "TOUR" };
      return reply(stored);
    }
    if (method === "put") {
      stored = { ...stored, ...body };
      return reply(stored);
    }
    if (method === "get") return reply(stored);
    throw new Error(`unexpected request ${method} ${url}`);
  };
});

const call = async (name: string, args: Record<string, unknown>) => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerOutboundContentTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1" }, () => client.callTool({ name, arguments: args }));
  const text = Array.isArray(result.content) ? result.content.map((part) => `${part?.text ?? ""}`).join("\n") : "";
  return { isError: result.isError === true, structured: result.structuredContent, text };
};

const writes = () => sent.filter((request) => request.method === "post" || request.method === "put");

describe("classic product tours", () => {
  test("a new draft gets the dashboard's classic defaults and no voice settings", async () => {
    const result = await call("create_outbound_draft", { type: "product_tour", name: "Inbox tour", productTour: { steps: STEPS } });

    assert.equal(result.isError, false, result.text);
    const [request] = writes();
    assert.equal(request.url, `${API}/engagement/product-tours`);
    const config = configOf(request.body);
    assert.equal(config.allowClose, true);
    assert.equal(config.backButton, true);
    assert.equal(config.gradient, true);
    assert.equal(config.playVoice, undefined);
    assert.equal(config.voice, undefined);
    assert.equal(config.showUnmuteModal, undefined);
  });

  test("takes a sender", async () => {
    const result = await call("create_outbound_draft", { type: "product_tour", name: "Inbox tour", productTour: { steps: STEPS, sender: SENDER } });

    assert.equal(result.isError, false, result.text);
    assert.equal(writes()[0].body.sender, SENDER);
  });

  test("changes the sender of a stored tour", async () => {
    stored = { _id: TOUR_ID, type: "TOUR", status: "draft", config: { type: "tour", steps: [] } };

    const result = await call("update_outbound_content", { type: "product_tour", id: TOUR_ID, productTour: { sender: SENDER } });

    assert.equal(result.isError, false, result.text);
    const [request] = writes();
    assert.equal(request.url, `${API}/engagement/product-tours/${TOUR_ID}`);
    assert.equal(request.body.sender, SENDER);
  });

  test("refuses voice settings and sends nothing (classic tours never talk)", async () => {
    const result = await call("create_outbound_draft", { type: "product_tour", name: "Inbox tour", productTour: { steps: STEPS, playVoice: false } });

    assert.equal(result.isError, true);
    assert.match(result.text, /co-browse/i);
    assert.deepEqual(writes(), []);
  });
});

describe("co-browse tours", () => {
  test("a new draft is saved as a co-browse tour with the dashboard's defaults", async () => {
    const result = await call("create_outbound_draft", { type: "cobrowse_tour", name: "Guided setup", productTour: { steps: STEPS } });

    assert.equal(result.isError, false, result.text);
    const [request] = writes();
    assert.equal(request.url, `${API}/engagement/cobrowse`);
    const config = configOf(request.body);
    assert.equal(config.type, "cobrowse");
    assert.equal(config.playVoice, true);
    assert.equal(config.voice, "nova");
    assert.equal(config.showUnmuteModal, true);
    assert.equal(config.joinedIndicatorPosition, "TOP_RIGHT");
    assert.ok(isRecord(result.structured));
    assert.equal(result.structured.type, "cobrowse_tour");
    assert.match(`${result.structured.reviewUrl}`, new RegExp(`/engagement/cobrowse-tours/${TOUR_ID}/edit$`));
  });

  test("takes voice, glow, unmute popup and indicator", async () => {
    const result = await call("create_outbound_draft", {
      type: "cobrowse_tour",
      name: "Guided setup",
      productTour: {
        steps: STEPS, playVoice: false, voice: "coral", gradient: false, showUnmuteModal: false, joinedIndicatorPosition: "BOTTOM_LEFT",
      },
    });

    assert.equal(result.isError, false, result.text);
    const [request] = writes();
    const config = configOf(request.body);
    assert.equal(config.playVoice, false);
    assert.equal(config.voice, "coral");
    assert.equal(config.gradient, false);
    assert.equal(config.showUnmuteModal, false);
    assert.equal(config.joinedIndicatorPosition, "BOTTOM_LEFT");
  });

  test("turning the voice off keeps the stored steps", async () => {
    const storedSteps = [{ type: "post", selector: "", message: { localized: { en: "Hi" } }, voice: "https://files.example/clip.mp3" }];
    stored = { _id: TOUR_ID, type: "TOUR", status: "draft", config: { type: "cobrowse", playVoice: true, voice: "nova", steps: storedSteps } };

    const result = await call("update_outbound_content", { type: "cobrowse_tour", id: TOUR_ID, productTour: { playVoice: false } });

    assert.equal(result.isError, false, result.text);
    const [request] = writes();
    assert.equal(request.url, `${API}/engagement/cobrowse/${TOUR_ID}`);
    const config = configOf(request.body);
    assert.equal(config.playVoice, false);
    assert.deepEqual(config.steps, storedSteps);
  });

  test("refuses a sender (a co-browse tour shows no teammate) and sends nothing", async () => {
    const result = await call("create_outbound_draft", { type: "cobrowse_tour", name: "Guided setup", productTour: { steps: STEPS, sender: SENDER } });

    assert.equal(result.isError, true);
    assert.match(result.text, /sender/);
    assert.deepEqual(writes(), []);
  });

  test("waits longer than other writes for the save, which makes the voice clips", async () => {
    await call("create_outbound_draft", { type: "cobrowse_tour", name: "Guided setup", productTour: { steps: STEPS } });
    stored = { _id: TOUR_ID, type: "TOUR", status: "draft", config: { type: "cobrowse", steps: [] } };
    await call("update_outbound_content", { type: "cobrowse_tour", id: TOUR_ID, productTour: { voice: "sage" } });

    const [create, update] = writes();
    assert.ok(create.timeout >= 60_000, `create waited ${create.timeout} ms`);
    assert.ok(update.timeout >= 60_000, `update waited ${update.timeout} ms`);
  });

  test("a failed save says the draft may exist, so the model checks before trying again", async () => {
    failWrites = true;

    const result = await call("create_outbound_draft", { type: "cobrowse_tour", name: "Guided setup", productTour: { steps: STEPS } });

    assert.equal(result.isError, true);
    assert.match(result.text, /list_outbound_messages/);
  });

  test("an ID of the other kind of tour points to that type", async () => {
    stored = null;

    const result = await call("update_outbound_content", { type: "product_tour", id: TOUR_ID, productTour: { allowClose: false } });

    assert.equal(result.isError, true);
    assert.match(result.text, /cobrowse_tour/);
  });

  test("refuses the classic back button and the any-interaction step and sends nothing", async () => {
    const backButton = await call("create_outbound_draft", { type: "cobrowse_tour", name: "Guided setup", productTour: { steps: STEPS, backButton: true } });
    const interaction = await call("create_outbound_draft", {
      type: "cobrowse_tour",
      name: "Guided setup",
      productTour: { steps: [{ kind: "pointer", selector: "#filters", message: { en: "Try it." }, advance: "INTERACTION" }] },
    });

    assert.equal(backButton.isError, true);
    assert.equal(interaction.isError, true);
    assert.deepEqual(writes(), []);
  });
});
