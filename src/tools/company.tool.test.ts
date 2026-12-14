// The company tools against a stubbed Gleap API: update_company sets, changes and clears a company's account owner
// (PUT /companies/{companyId} takes `owner` or `ownerEmail`) and says so when the API ignored an owner that is not
// a project member; get_companies lists each company's owner. Drives the real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerCompanyTools } from "./company.tool.js";
import { runWithCreds } from "../utils/credentials.js";

type Sent = { method: string; url: string; params: Record<string, unknown>; body: unknown };
type Member = { id: string; email: string };

const API = "https://gleap-api.invalid/v3";
const MEMBER: Member = { id: "6900e8778e07282da8c6a72a", email: "anna@example.com" };
const OTHER_MEMBER: Member = { id: "690a1215ceaf0e8635e803d7", email: "ben@example.com" };

let sent: Sent[];
let stored: Record<string, unknown>;
let listRows: Record<string, unknown>[];

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isClear = (value: unknown) => value === null || (typeof value === "string" && value.trim() === "");

// What PUT /companies/{companyId} does with an owner: `owner` (a user id) wins over `ownerEmail`, null clears,
// anything that is not a project member is ignored while the rest of the update still saves.
const applyOwner = (body: Record<string, unknown>) => {
  const key = body.owner !== undefined ? "owner" : body.ownerEmail !== undefined ? "ownerEmail" : null;
  if (!key) return;
  if (isClear(body[key])) {
    delete stored.owner;
    delete stored.ownerEmail;
    return;
  }
  const wanted = `${body[key]}`.trim().toLowerCase();
  const member = [MEMBER, OTHER_MEMBER].find((candidate) => (key === "owner" ? candidate.id : candidate.email) === wanted);
  if (!member) return;
  stored.owner = member.id;
  stored.ownerEmail = member.email;
};

beforeEach(() => {
  sent = [];
  stored = { _id: "6b0000000000000000000001", companyId: "acme", name: "ACME", plan: "Gold" };
  listRows = [];
  axios.defaults.adapter = async (config) => {
    const method = `${config.method ?? "get"}`;
    const url = `${config.url ?? ""}`;
    const params: Record<string, unknown> = { ...config.params };
    const body: unknown = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    sent.push({ method, url, params, body });
    if (method === "put" && url === `${API}/companies/acme` && isRecord(body)) {
      const { owner: _owner, ownerEmail: _ownerEmail, ...fields } = body;
      stored = { ...stored, ...fields };
      applyOwner(body);
      return { data: { ...stored }, status: 200, statusText: "OK", headers: {}, config };
    }
    if (method === "get" && url === `${API}/companies`) {
      return { data: listRows, status: 200, statusText: "OK", headers: {}, config };
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
});

const call = async (name: string, args: Record<string, unknown>) => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerCompanyTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1" }, () => client.callTool({ name, arguments: args }));
  const text = Array.isArray(result.content) ? result.content.map((part) => `${part?.text ?? ""}`).join("\n") : "";
  return { isError: result.isError === true, structured: result.structuredContent, text };
};

const puts = () => sent.filter((request) => request.method === "put");

describe("update_company: account owner", () => {
  test("sets the owner by a teammate's email and returns the saved company", async () => {
    const result = await call("update_company", { companyId: "acme", ownerEmail: MEMBER.email });

    assert.equal(result.isError, false);
    assert.deepEqual(puts().map((request) => request.body), [{ ownerEmail: MEMBER.email }]);
    assert.ok(isRecord(result.structured));
    assert.equal(result.structured.owner, MEMBER.id);
    assert.equal(result.structured.ownerEmail, MEMBER.email);
  });

  test("sets the owner by a teammate's user id", async () => {
    const result = await call("update_company", { companyId: "acme", owner: OTHER_MEMBER.id });

    assert.equal(result.isError, false);
    assert.deepEqual(puts().map((request) => request.body), [{ owner: OTHER_MEMBER.id }]);
    assert.ok(isRecord(result.structured));
    assert.equal(result.structured.ownerEmail, OTHER_MEMBER.email);
  });

  test("an email in another letter case still counts as set", async () => {
    const result = await call("update_company", { companyId: "acme", ownerEmail: "  Anna@Example.COM " });

    assert.equal(result.isError, false);
    assert.ok(isRecord(result.structured));
    assert.equal(result.structured.owner, MEMBER.id);
  });

  test("sends the owner together with the other fields in one write", async () => {
    const result = await call("update_company", { companyId: "acme", plan: "Platinum", ownerEmail: MEMBER.email });

    assert.equal(result.isError, false);
    assert.deepEqual(puts().map((request) => request.body), [{ plan: "Platinum", ownerEmail: MEMBER.email }]);
  });

  test("null removes the owner", async () => {
    stored.owner = MEMBER.id;
    stored.ownerEmail = MEMBER.email;

    const result = await call("update_company", { companyId: "acme", ownerEmail: null });

    assert.equal(result.isError, false);
    assert.deepEqual(puts().map((request) => request.body), [{ ownerEmail: null }]);
    assert.ok(isRecord(result.structured));
    assert.equal(result.structured.owner, undefined);
  });

  test("an owner the API ignored reads as an error that says the rest was saved and how to find a teammate", async () => {
    const result = await call("update_company", { companyId: "acme", plan: "Platinum", ownerEmail: "someone@elsewhere.com" });

    assert.equal(result.isError, true);
    assert.equal(puts().length, 1);
    assert.equal(stored.plan, "Platinum");
    assert.match(result.text, /someone@elsewhere\.com/);
    assert.match(result.text, /get_users/);
    assert.match(result.text, /saved/i);
  });

  test("an owner id the API ignored reads as an error too", async () => {
    const result = await call("update_company", { companyId: "acme", owner: "6b0000000000000000000099" });

    assert.equal(result.isError, true);
    assert.match(result.text, /get_users/);
  });

  test("refuses owner and ownerEmail together without writing", async () => {
    const result = await call("update_company", { companyId: "acme", plan: "Platinum", owner: MEMBER.id, ownerEmail: OTHER_MEMBER.email });

    assert.equal(result.isError, true);
    assert.equal(sent.length, 0);
  });

  test("refuses an owner that is not a user id without writing", async () => {
    const result = await call("update_company", { companyId: "acme", plan: "Platinum", owner: "anna@example.com" });

    assert.equal(result.isError, true);
    assert.equal(sent.length, 0);
  });
});

describe("update_company: without an owner", () => {
  test("sends exactly the fields it was given, no owner key", async () => {
    const result = await call("update_company", {
      companyId: "acme",
      name: "ACME Inc.",
      plan: "Gold",
      domain: "acme.com",
      value: 1200,
      address: { city: "Vienna" },
      customData: { tier: "gold" },
    });

    assert.equal(result.isError, false);
    assert.deepEqual(puts().map((request) => request.body), [
      { name: "ACME Inc.", plan: "Gold", domain: "acme.com", value: 1200, address: { city: "Vienna" }, customData: { tier: "gold" } },
    ]);
  });

  test("still refuses a call with nothing to update", async () => {
    const result = await call("update_company", { companyId: "acme" });

    assert.equal(result.isError, true);
    assert.equal(sent.length, 0);
  });
});

describe("get_companies: account owner", () => {
  test("lists each company's owner, null where it has none", async () => {
    listRows = [
      { _id: "6b0000000000000000000001", companyId: "acme", name: "ACME", owner: MEMBER.id, ownerEmail: MEMBER.email },
      { _id: "6b0000000000000000000002", companyId: "beta", name: "Beta" },
    ];

    const result = await call("get_companies", {});

    assert.equal(result.isError, false);
    assert.ok(isRecord(result.structured));
    const rows = result.structured.results;
    assert.ok(Array.isArray(rows));
    assert.deepEqual(
      rows.map((row) => (isRecord(row) ? { companyId: row.companyId, owner: row.owner, ownerEmail: row.ownerEmail } : row)),
      [
        { companyId: "acme", owner: MEMBER.id, ownerEmail: MEMBER.email },
        { companyId: "beta", owner: null, ownerEmail: null },
      ],
    );
  });
});
