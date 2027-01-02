// Email groups against a stubbed Gleap API: get_email_groups lists them, the four email draft tools store the chosen
// one, a group never goes with a conversational email, and every view of an email says which group it is in. Drives the
// real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios, { AxiosError } from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerEmailAutomationTools } from "./email-automation.tool.js";
import { registerEmailGroupTools } from "./emailGroups.tool.js";
import { registerMarketingDraftTools } from "./marketing-drafts.tool.js";
import { runWithCreds } from "../utils/credentials.js";

type Sent = { method: string; path: string; body: Record<string, unknown> };

const ID = "6b0000000000000000000001";
const GROUPS = [
  { id: "newsletter", name: "Newsletter", leftCount: 12, inUse: true },
  { id: "outages", name: "Outages and security", leftCount: null, inUse: false },
];
const REFUSAL = "This email group does not exist.";
const content = {
  name: "Outage on Monday",
  subject: { en: "Outage" },
  message: { en: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "We were down." }] }] } },
};
const newsletterDraft = { _id: ID, type: "EMAIL", status: "draft", frequencyType: "fixed", frequency: "once", emailStyle: "company" };
const triggeredDraft = { ...newsletterDraft, frequencyType: "dynamic", emailCategory: "conversational" };

let sent: Sent[];
let stored: Record<string, unknown>;
let refuseWrites: boolean;

beforeEach(() => {
  sent = [];
  stored = { ...newsletterDraft };
  refuseWrites = false;
  axios.defaults.adapter = async (config) => {
    const method = `${config.method ?? "get"}`;
    const path = new URL(`${config.url}`).pathname.replace(/^\/v3/, "");
    const body: Record<string, unknown> = typeof config.data === "string" ? JSON.parse(config.data) : {};
    sent.push({ method, path, body });
    const answer = { status: 200, statusText: "OK", headers: {}, config };
    if (path === "/email-groups") return { ...answer, data: { groups: GROUPS } };
    if (method === "get") return { ...answer, data: stored };
    if (refuseWrites) {
      const data = { error: { statusCode: 400, message: REFUSAL } };
      throw new AxiosError("Bad Request", "ERR_BAD_REQUEST", config, null, { ...answer, status: 400, data });
    }
    stored = { ...stored, ...body };
    return { ...answer, data: stored };
  };
});

const call = async (name: string, args: Record<string, unknown>) => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerEmailGroupTools(server);
  registerMarketingDraftTools(server);
  registerEmailAutomationTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1" }, () => client.callTool({ name, arguments: args }));
  const text = Array.isArray(result.content) ? result.content.map((part) => `${part?.text ?? ""}`).join("\n") : "";
  const structured: Record<string, unknown> = { ...(result.structuredContent ?? {}) };
  const look: Record<string, unknown> = { ...(structured.look ?? {}) };
  return { isError: result.isError === true, structured, look, text };
};

const writes = () => sent.filter((request) => request.method !== "get").map((request) => request.body);

test("get_email_groups lists the groups in their order", async () => {
  const result = await call("get_email_groups", {});

  assert.equal(result.isError, false, result.text);
  assert.deepEqual(result.structured.groups, GROUPS);
  assert.deepEqual(sent.map(({ method, path }) => [method, path]), [["get", "/email-groups"]]);
});

describe("creating an email in a group", () => {
  for (const [name, choice] of [
    ["create_newsletter_draft", {}],
    ["create_email", { kind: "newsletter" }],
    ["create_email", { kind: "automated" }],
    ["create_email", { kind: "automated", emailCategory: "marketing" }],
  ] as const) {
    test(`${name} ${JSON.stringify(choice)} stores it as a marketing email`, async () => {
      const result = await call(name, { ...content, ...choice, emailGroup: "outages" });

      assert.equal(result.isError, false, result.text);
      assert.deepEqual(writes().map((body) => [body.emailGroup, body.emailCategory]), [["outages", "marketing"]]);
      assert.deepEqual([result.look.emailGroup, result.look.emailCategory], ["outages", "marketing"]);
    });
  }

  for (const [name, args, category] of [
    ["create_newsletter_draft", content, "marketing"],
    ["create_email", { ...content, kind: "automated" }, "conversational"],
  ] as const) {
    test(`${name} without one sends none and stays ${category}`, async () => {
      await call(name, args);

      assert.deepEqual(writes().map((body) => ["emailGroup" in body, body.emailCategory]), [[false, category]]);
    });
  }
});

describe("changing the group of an email", () => {
  test("update_newsletter_draft writes only the group", async () => {
    const result = await call("update_newsletter_draft", { draftId: ID, emailGroup: "outages" });

    assert.equal(result.isError, false, result.text);
    assert.deepEqual(writes(), [{ status: "draft", emailGroup: "outages" }]);
    assert.equal(result.look.emailGroup, "outages");
  });

  test("update_email turns a conversational email into a marketing one", async () => {
    stored = { ...triggeredDraft };
    const result = await call("update_email", { emailId: ID, emailGroup: "outages" });

    assert.equal(result.isError, false, result.text);
    assert.deepEqual(writes(), [{ status: "draft", emailGroup: "outages", emailCategory: "marketing" }]);
    assert.deepEqual([result.look.emailGroup, result.look.emailCategory], ["outages", "marketing"]);
  });

  test("update_email of other fields leaves group and category alone", async () => {
    stored = { ...triggeredDraft, emailCategory: "marketing", emailGroup: "outages" };
    const result = await call("update_email", { emailId: ID, name: "Renamed" });

    assert.deepEqual(writes(), [{ status: "draft", name: "Renamed" }]);
    assert.equal(result.look.emailGroup, "outages");
  });
});

describe("a group that cannot be used", () => {
  for (const [name, args] of [
    ["create_email", { ...content, kind: "automated" }],
    ["update_email", { emailId: ID }],
  ] as const) {
    test(`${name} refuses one together with conversational before calling Gleap`, async () => {
      const result = await call(name, { ...args, emailCategory: "conversational", emailGroup: "outages" });

      assert.equal(result.isError, true);
      assert.match(result.text, /conversational/);
      assert.deepEqual(sent, []);
    });
  }

  test("one the project does not have reads as an error with the API's reason", async () => {
    refuseWrites = true;
    const result = await call("create_newsletter_draft", { ...content, emailGroup: "gone" });

    assert.equal(result.isError, true);
    assert.ok(result.text.includes(REFUSAL), result.text);
  });
});

describe("reading the group of an email", () => {
  for (const [label, email, emailGroup] of [
    ["the stored one of a marketing email", { ...newsletterDraft, emailGroup: "outages" }, "outages"],
    ["null when nobody chose one", newsletterDraft, null],
    ["null on a conversational email, whatever is stored", { ...triggeredDraft, emailGroup: "outages" }, null],
  ] as const) {
    test(`get_email and get_email_automation show ${label}`, async () => {
      stored = { ...email };

      assert.equal((await call("get_email", { emailId: ID })).look.emailGroup, emailGroup);
      assert.equal((await call("get_email_automation", { emailId: ID })).structured.emailGroup, emailGroup);
    });
  }
});
