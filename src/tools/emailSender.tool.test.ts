// The custom sender of an email (`customSender`) against a stubbed Gleap API: the four email draft tools store it as
// config.customSender, an update keeps the rest of the stored config (PUT replaces config as a whole), and an address
// the API refuses reads as an error. Drives the real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios, { AxiosError } from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerEmailAutomationTools } from "./email-automation.tool.js";
import { registerMarketingDraftTools } from "./marketing-drafts.tool.js";
import { runWithCreds } from "../utils/credentials.js";

type Sent = { method: string; body: Record<string, unknown> };

const ID = "6b0000000000000000000001";
const SENDER = { senderName: "Anna from ACME", senderEmail: "anna@acme.example" };
const OLD_SENDER = { senderName: "News", senderEmail: "news@acme.example" };
const REFUSAL = "The sender address anna@other.example is not on a sending domain your workspace has verified.";
const content = {
  name: "Weekly update",
  subject: { en: "This week" },
  message: { en: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Shipped." }] }] } },
};
const newsletterDraft = { _id: ID, type: "EMAIL", status: "draft", frequencyType: "fixed", frequency: "once", emailStyle: "company" };

let sent: Sent[];
let stored: Record<string, unknown>;
let refuseWrites: boolean;

beforeEach(() => {
  sent = [];
  stored = { ...newsletterDraft };
  refuseWrites = false;
  axios.defaults.adapter = async (config) => {
    const method = `${config.method ?? "get"}`;
    const body: Record<string, unknown> = typeof config.data === "string" ? JSON.parse(config.data) : {};
    sent.push({ method, body });
    const answer = { status: 200, statusText: "OK", headers: {}, config };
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
  registerMarketingDraftTools(server);
  registerEmailAutomationTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1" }, () => client.callTool({ name, arguments: args }));
  const text = Array.isArray(result.content) ? result.content.map((part) => `${part?.text ?? ""}`).join("\n") : "";
  const structured: Record<string, unknown> = { ...(result.structuredContent ?? {}) };
  return { isError: result.isError === true, structured, text };
};

const writes = () => sent.filter((request) => request.method !== "get").map((request) => request.body);

describe("creating an email with a custom sender", () => {
  for (const [name, args] of [
    ["create_newsletter_draft", content],
    ["create_email", { ...content, kind: "automated" }],
  ] as const) {
    test(`${name} stores the name and address`, async () => {
      const result = await call(name, { ...args, customSender: SENDER });

      assert.equal(result.isError, false, result.text);
      assert.deepEqual(writes().map((body) => body.config), [{ customSender: SENDER }]);
      assert.equal(writes()[0]?.status, "draft");
    });

    test(`${name} without one sends no config`, async () => {
      await call(name, args);

      assert.equal(writes().length, 1);
      assert.equal("config" in (writes()[0] ?? {}), false);
    });
  }
});

describe("changing the custom sender of an email", () => {
  for (const [name, idField] of [["update_newsletter_draft", "draftId"], ["update_email", "emailId"]] as const) {
    test(`${name} replaces it and keeps the rest of the stored config`, async () => {
      stored = { ...stored, config: { customSender: OLD_SENDER, other: { kept: true } } };
      const result = await call(name, { [idField]: ID, customSender: SENDER });

      assert.equal(result.isError, false, result.text);
      assert.deepEqual(writes(), [{ status: "draft", config: { customSender: SENDER, other: { kept: true } } }]);
    });

    test(`${name} with null goes back to the default sender`, async () => {
      stored = { ...stored, config: { customSender: OLD_SENDER, other: { kept: true } } };
      const result = await call(name, { [idField]: ID, customSender: null });

      assert.equal(result.isError, false, result.text);
      assert.deepEqual(writes(), [{ status: "draft", config: { other: { kept: true } } }]);
    });

    test(`${name} of other fields leaves the stored config alone`, async () => {
      stored = { ...stored, config: { customSender: OLD_SENDER } };
      await call(name, { [idField]: ID, name: "Renamed" });

      assert.deepEqual(writes(), [{ status: "draft", name: "Renamed" }]);
    });
  }

  test("update_email changes it on a live automated email without touching the status", async () => {
    stored = { ...stored, status: "live", sentAt: "2026-09-01", frequencyType: "dynamic" };
    const result = await call("update_email", { emailId: ID, customSender: SENDER });

    assert.equal(result.isError, false, result.text);
    assert.deepEqual(writes(), [{ config: { customSender: SENDER } }]);
    assert.equal(result.structured.status, "live");
  });
});

describe("a custom sender that cannot be used", () => {
  for (const [label, customSender] of [
    ["an invalid address", { ...SENDER, senderEmail: "anna" }],
    ["an address without a name", { senderEmail: SENDER.senderEmail }],
    ["an empty name", { ...SENDER, senderName: " " }],
  ] as const) {
    test(`${label} is refused before anything is written`, async () => {
      const result = await call("create_newsletter_draft", { ...content, customSender });

      assert.equal(result.isError, true);
      assert.deepEqual(sent, []);
    });
  }

  test("a domain the workspace has not verified reads as an error with the API's reason", async () => {
    refuseWrites = true;
    const result = await call("update_email", { emailId: ID, customSender: { ...SENDER, senderEmail: "anna@other.example" } });

    assert.equal(result.isError, true);
    assert.ok(result.text.includes(REFUSAL), result.text);
  });
});

describe("reading the custom sender before publishing", () => {
  test("get_email_automation shows it, and null without one", async () => {
    stored = { ...stored, config: { customSender: OLD_SENDER } };
    assert.deepEqual((await call("get_email_automation", { emailId: ID })).structured.customSender, OLD_SENDER);

    stored = { ...newsletterDraft };
    assert.equal((await call("get_email_automation", { emailId: ID })).structured.customSender, null);
  });
});
