// get_customer_records: one contact in the workspace of the customer who wrote the ticket, for a Kai Code run on a
// ticket only. Every other caller is refused before any API call, a customer-scoped request too; the contact asked
// for goes in the request body, never in the URL.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import axios from 'axios';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';

process.env.GLEAP_API_BASE = 'https://gleap-api.invalid/v3';
const { registerCustomerRecordsTools } = await import('../src/tools/customerRecords.tool.js');
const { readCreds, runWithCreds } = await import('../src/utils/credentials.js');
const { applySessionScopePolicy } = await import('../src/utils/sessionScope.js');
const { applyShareTokenRedaction } = await import('../src/utils/shareTokenRedaction.js');

const API = 'https://gleap-api.invalid/v3';
const TICKET = '0123456789abcdef01234567';
const FOUND = {
  projects: [{ id: 'p9', name: 'Shop app' }],
  contacts: [{ id: 'c1', email: 'ana@shop.example', projectName: 'Shop app', identityHistory: [], recentTickets: [] }],
  note: 'Kai Code read a contact.',
};

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const delegateKey = (claims: Record<string, unknown> = {}) =>
  `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ id: 'kai-delegate', projectId: 'p1', userType: 'service_account', ...claims })}.signature`;
type Headers = Record<string, string>;
const headersOf = (headers: Headers) => (name: string) => headers[name.toLowerCase()];
const bearerRequest = (apiKey: string, headers: Headers = {}) => ({ auth: { clientId: 'gleap-kai', scopes: [], extra: { projectId: 'p1', apiKey } }, header: headersOf(headers) });
const headerKeyRequest = (apiKey: string) => ({ header: headersOf({ 'x-gleap-api-key': apiKey, 'x-gleap-project-id': 'p1' }) });
type Caller = Parameters<typeof readCreds>[0];

let requests: { method: string; url: string; body: unknown }[];
let status: number;
beforeEach(() => {
  requests = [];
  status = 200;
  axios.defaults.adapter = async (config) => {
    requests.push({ method: String(config.method), url: String(config.url), body: typeof config.data === 'string' && config.data ? JSON.parse(config.data) : undefined });
    if (config.url === `${API}/tickets/${TICKET}`) return { data: { _id: TICKET, session: 'customer-session' }, status: 200, statusText: 'OK', headers: {}, config };
    if (status >= 400) {
      const response = { data: { message: 'The customer-record lookup is not available in this project.' }, status, statusText: 'Forbidden', headers: {}, config };
      throw new axios.AxiosError('Request failed', axios.AxiosError.ERR_BAD_REQUEST, config, null, response);
    }
    return { data: FOUND, status: 200, statusText: 'OK', headers: {}, config };
  };
});

const call = async (args: Record<string, unknown>, request: unknown) => {
  const server = new McpServer({ name: 'gleap-mcp-test', version: '0.0.0' });
  applyShareTokenRedaction(server);
  applySessionScopePolicy(server);
  registerCustomerRecordsTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = CallToolResultSchema.parse(await runWithCreds(readCreds(request as Caller), () => client.callTool({ name: 'get_customer_records', arguments: args })));
  return { result, text: result.content.map((item) => (item.type === 'text' ? item.text : '')).join('\n') };
};
const pinned = () => bearerRequest(delegateKey({ ticketPin: TICKET }));

describe('get_customer_records', () => {
  test('a Kai Code run on a ticket: the contact goes in the body of one POST, and the answer comes back', async () => {
    const { result } = await call({ email: 'ana@shop.example' }, pinned());
    assert.notEqual(result.isError, true);
    assert.deepEqual(requests, [{ method: 'post', url: `${API}/gleapcode/customer-records/agent/lookup`, body: { email: 'ana@shop.example' } }]);
    assert.deepEqual((result.structuredContent as typeof FOUND).contacts[0].email, 'ana@shop.example');
  });

  test('by user id', async () => {
    await call({ userId: 'u_881' }, pinned());
    assert.deepEqual(requests[0].body, { userId: 'u_881' });
  });

  test('neither or both of email and userId is refused before any call', async () => {
    for (const args of [{}, { email: 'ana@shop.example', userId: 'u_881' }]) {
      const { result, text } = await call(args, pinned());
      assert.equal(result.isError, true);
      assert.match(text, /email or the userId/);
    }
    assert.deepEqual(requests, []);
  });

  test('no pinned ticket: refused before any call', async () => {
    const callers = [bearerRequest(delegateKey()), bearerRequest('gleap-secret-api-key'), headerKeyRequest(delegateKey({ ticketPin: TICKET }))];
    for (const request of callers) {
      const { result, text } = await call({ email: 'ana@shop.example' }, request);
      assert.equal(result.isError, true);
      assert.match(text, /only in a Kai Code run on a ticket/);
    }
    assert.deepEqual(requests, []);
  });

  test('a customer-scoped run is refused, on its own ticket too', async () => {
    const { result } = await call({ email: 'ana@shop.example' }, bearerRequest(delegateKey({ ticketPin: TICKET }), { 'x-gleap-scope-session': 'customer-session' }));
    assert.equal(result.isError, true);
    assert.deepEqual(requests.filter((request) => request.url.includes('customer-records')), []);
  });

  test("a project that is not Gleap's own: the API's refusal reads as an error", async () => {
    status = 403;
    const { result, text } = await call({ email: 'ana@shop.example' }, pinned());
    assert.equal(result.isError, true);
    assert.match(text, /not available in this project/);
  });
});
