// coding_task on a connection that covers several Gleap projects: the project is named once, in the action's input,
// as for the tool the action runs. Drives the real SDK server over an in-memory transport, wired as buildServer does.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";

process.env.GLEAP_API_BASE = "https://gleap-api.invalid/v3";
const { registerCodingTaskTool } = await import("./codingTask.tool.js");
const { registerSessionTools } = await import("./session.tool.js");
const { runWithCreds } = await import("../utils/credentials.js");
const { applyAgentSessionSignals } = await import("../utils/agentSession.js");
const { applyProjectSelection, registerProjectTools } = await import("../utils/projectSelection.js");
const { applySessionScopePolicy } = await import("../utils/sessionScope.js");
const { recordRegisteredTools } = await import("../utils/toolRegistry.js");

const GLEAP = { projectId: "64a000000000000000000001", name: "Gleap", apiKey: "key-gleap" };
const ACME = { projectId: "64a000000000000000000002", name: "Acme Web", apiKey: "key-acme" };
const PROJECTS = [GLEAP, ACME];
const multi = { apiKey: GLEAP.apiKey, projectId: GLEAP.projectId, projects: PROJECTS };
const SESSION = "64f0c0ffee0000000000abcd";
const PLAN = [{ content: "Find the cause", status: "in_progress" }];

type Sent = { method: string; project: string; authorization: string; session: string };
let sent: Sent[];
beforeEach(() => {
  sent = [];
  axios.defaults.adapter = async (config) => {
    const headers = config.headers.toJSON();
    sent.push({
      method: String(config.method),
      project: String(headers.project),
      authorization: String(headers.Authorization),
      session: String(headers["X-Gleap-Session-Id"]),
    });
    return { data: { success: true }, status: 200, statusText: "OK", headers: {}, config };
  };
});

const connect = async () => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  const registered = recordRegisteredTools(server);
  applyAgentSessionSignals(server);
  applyProjectSelection(server, PROJECTS);
  registerProjectTools(server, PROJECTS);
  applySessionScopePolicy(server);
  registerSessionTools(server);
  registerCodingTaskTool(server, registered);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
};
const codingTask = async (args: Record<string, unknown>) => {
  const client = await connect();
  const result = CallToolResultSchema.parse(await runWithCreds(multi, () => client.callTool({ name: "coding_task", arguments: args })));
  return { result, text: result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n") };
};

describe("coding_task on a multi-project connection", () => {
  test("a change without a project is refused before Gleap is called", async () => {
    const { result, text } = await codingTask({ action: "plan", input: { sessionId: SESSION, items: PLAN } });
    assert.equal(result.isError, true);
    assert.match(text, /projectId/);
    assert.deepEqual(sent, []);
  });

  test("the project named in the input is the one changed, with its key and the session the call names", async () => {
    const { result } = await codingTask({ action: "plan", input: { sessionId: SESSION, items: PLAN, projectId: ACME.projectId } });
    assert.notEqual(result.isError, true);
    assert.deepEqual(sent, [{ method: "post", project: ACME.projectId, authorization: `Bearer ${ACME.apiKey}`, session: SESSION }]);
  });

  test("help lists projectId among an action's fields", async () => {
    const { result } = await codingTask({ action: "help" });
    const actions = (result.structuredContent as { actions?: Record<string, { input: { properties?: Record<string, unknown> } }> }).actions ?? {};
    assert.ok(actions.plan.input.properties && "projectId" in actions.plan.input.properties);
    assert.deepEqual(sent, []);
  });
});
