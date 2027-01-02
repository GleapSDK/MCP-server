// A customer-scoped run that names one of this customer's older tickets, which the Gleap API does not open for it,
// is refused with the real reason: never as another customer's ticket, and never as one that does not exist.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import axios, { AxiosError } from 'axios';
import { z } from 'zod';

process.env.GLEAP_API_BASE = 'https://gleap-api.invalid/v3';
const { registerFeatureRequestTools } = await import('../src/tools/featurerequest.tool.js');
const { registerTicketTools } = await import('../src/tools/ticket.tool.js');
const { readCreds, runWithCreds } = await import('../src/utils/credentials.js');
const { applySessionScopePolicy } = await import('../src/utils/sessionScope.js');

const CUSTOMER = '6af6b7db070ffebd0a48c31f';
const OLDER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const MISSING = 'bbbbbbbbbbbbbbbbbbbbbbbb';

const tools = new Map();
const registry = { registerTool(name, config, handler) { tools.set(name, { config, handler }); } };
applySessionScopePolicy(registry);
registerTicketTools(registry);
registerFeatureRequestTools(registry);

let writes;
beforeEach(() => {
  writes = 0;
  axios.defaults.adapter = async (config) => {
    if (config.method !== 'get') writes += 1;
    const details = config.url.endsWith(OLDER) ? { type: 'contact_history_limited' } : {};
    const data = { error: { statusCode: 404, title: 'Not Found', message: 'Not Found', details } };
    const response = { data, status: 404, statusText: 'Not Found', headers: {}, config };
    throw new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, {}, response);
  };
});

const headers = { 'x-gleap-api-key': 'test-only', 'x-gleap-project-id': 'test-project', 'x-gleap-scope-session': CUSTOMER };
const call = (name, args) =>
  runWithCreds(readCreds({ header: (key) => headers[key.toLowerCase()] }), async () => {
    const { config, handler } = tools.get(name);
    return handler(z.object(config.inputSchema).parse(args));
  });

describe("scope: an older ticket of the run's customer", () => {
  const calls = [
    ['get_ticket', { ticketId: OLDER }],
    ['create_feature_request', { title: 'Weekly CSV export', description: 'Email a weekly CSV export of closed tickets.', customerEmail: 'customer@acme.test', linkedTicketIds: [OLDER] }],
  ];
  for (const [name, args] of calls) {
    test(`${name} -> refused, and told that a teammate can look it up`, async () => {
      const result = await call(name, args);

      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /only open recent conversations/);
      assert.doesNotMatch(result.content[0].text, /different customer/);
      assert.equal(writes, 0);
    });
  }

  test('a ticket that is not found -> refused as before', async () => {
    const result = await call('get_ticket', { ticketId: MISSING });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /different customer/);
  });
});
