// A customer-scoped run may always act on the ticket it serves. The Gleap
// Server names that ticket in `x-gleap-scope-ticket` next to the customer
// scope. Ticket #275413: the customer was unverified, so the Server scoped the
// run to no customer (the all-zero session), and create_feature_request with
// the run's own ticket in linkedTicketIds was refused as "a different
// customer". Another customer's ticket stays refused, also one linked to the
// run's ticket: a linked feature request carries other customers' upvotes, and
// roadmap items have their own tools (get_feature_request).
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import axios from 'axios';
import { z } from 'zod';

process.env.GLEAP_API_BASE = 'https://gleap-api.invalid/v3';
const { registerFeatureRequestTools } = await import('../src/tools/featurerequest.tool.js');
const { registerTicketTools } = await import('../src/tools/ticket.tool.js');
const { readCreds, runWithCreds } = await import('../src/utils/credentials.js');
const { applySessionScopePolicy } = await import('../src/utils/sessionScope.js');

const API = 'https://gleap-api.invalid/v3';
const NO_CUSTOMER = '000000000000000000000000';
const CUSTOMER = '6af6b7db070ffebd0a48c31f';
const RUN_TICKET = '6b28ea96472bffc4a9c48998';
const LINKED_FR = '6b28eaeba9ee8bfaa84fdce6';
const LINKED_OTHER = 'dddddddddddddddddddddddd';
const OTHER = 'cccccccccccccccccccccccc';
const FR_ID = '0123456789abcdef01234567';
const contact = { _id: CUSTOMER, email: 'customer@acme.test', name: 'Casey Customer' };
const created = { id: FR_ID, title: 'Weekly CSV export', status: 'OPEN', shareUrl: null };

const tickets = {
  [RUN_TICKET]: { _id: RUN_TICKET, bugId: 275413, type: 'INQUIRY', session: { _id: CUSTOMER }, linkedTickets: [RUN_TICKET, LINKED_FR] },
  275413: { _id: RUN_TICKET, bugId: 275413, type: 'INQUIRY', session: { _id: CUSTOMER }, linkedTickets: [RUN_TICKET, LINKED_FR] },
  [LINKED_FR]: { _id: LINKED_FR, type: 'FEATURE_REQUEST', session: 'someone-else', linkedTickets: [{ _id: RUN_TICKET }] },
  [LINKED_OTHER]: { _id: LINKED_OTHER, type: 'BUG', session: 'someone-else', linkedTickets: [RUN_TICKET] },
  [OTHER]: { _id: OTHER, type: 'INQUIRY', session: 'someone-else', linkedTickets: [] },
};

const tools = new Map();
const registry = { registerTool(name, config, handler) { tools.set(name, { config, handler }); } };
applySessionScopePolicy(registry);
registerTicketTools(registry);
registerFeatureRequestTools(registry);

let requests;
beforeEach(() => {
  requests = [];
  axios.defaults.adapter = async (config) => {
    requests.push({ method: config.method, url: config.url, body: typeof config.data === 'string' && config.data ? JSON.parse(config.data) : undefined });
    const path = config.url.slice(API.length);
    let data;
    if (config.method === 'post') data = created;
    else if (path === `/sessions/${CUSTOMER}`) data = contact;
    else if (path.endsWith('/activity-logs')) data = [];
    else if (path.startsWith('/tickets/')) data = tickets[decodeURIComponent(path.slice('/tickets/'.length))];
    if (data === undefined) throw new Error(`unexpected request ${config.url}`);
    return { data, status: 200, statusText: 'OK', headers: {}, config };
  };
});

const headersOf = (headers) => (name) => headers[name.toLowerCase()];
const scopedRequest = (scope, ticket) => ({
  header: headersOf({
    'x-gleap-api-key': 'test-only',
    'x-gleap-project-id': 'test-project',
    'x-gleap-scope-session': scope,
    ...(ticket ? { 'x-gleap-scope-ticket': ticket } : {}),
  }),
});
const call = (name, args, request) =>
  runWithCreds(readCreds(request), async () => {
    const { config, handler } = tools.get(name);
    return handler(z.object(config.inputSchema).parse(args));
  });
const posts = () => requests.filter((request) => request.method === 'post');
const createArgs = (linkedTicketIds) => ({
  title: 'Weekly CSV export',
  description: 'Email a weekly CSV export of closed tickets.',
  customerEmail: 'someone@elsewhere.test',
  customerName: 'Someone',
  linkedTicketIds,
});

describe('scope: the run may act on its own ticket', () => {
  describe('unverified customer (scoped to no customer)', () => {
    const unverified = scopedRequest(NO_CUSTOMER, RUN_TICKET);

    test('create_feature_request linking the run ticket -> filed, with no customer email recorded', async () => {
      const result = await call('create_feature_request', createArgs([RUN_TICKET]), unverified);

      assert.equal(result.isError, undefined);
      const [post] = posts();
      assert.equal(post.url, `${API}/tickets/tracker-tickets`);
      assert.deepEqual(post.body.linkedTicketIds, [RUN_TICKET]);
      assert.equal(post.body.customerEmail, undefined);
      assert.equal(post.body.customerName, undefined);
      assert.doesNotMatch(JSON.stringify(post.body), /someone@elsewhere|Someone/);
    });

    test('the run ticket listed twice -> filed once, linked once', async () => {
      const result = await call('create_feature_request', createArgs([RUN_TICKET, RUN_TICKET]), unverified);

      assert.equal(result.isError, undefined);
      assert.deepEqual(posts()[0].body.linkedTicketIds, [RUN_TICKET]);
    });

    test('the run ticket by its ticket number -> filed', async () => {
      const result = await call('create_feature_request', createArgs(['275413']), unverified);

      assert.equal(result.isError, undefined);
      assert.equal(posts().length, 1);
    });

    test("another customer's ticket in linkedTicketIds -> refused as unverified customer, nothing filed", async () => {
      const result = await call('create_feature_request', createArgs([RUN_TICKET, OTHER]), unverified);

      assert.equal(result.isError, true);
      assert.equal(result.structuredContent.sessionScope, true);
      assert.match(result.content[0].text, /not verified/);
      assert.equal(posts().length, 0);
    });

    test('a ticket-id tool on the run ticket -> runs', async () => {
      const result = await call('get_ticket_activity_log', { ticketId: RUN_TICKET }, unverified);

      assert.ok(!result.isError);
      assert.ok(requests.some((request) => request.url === `${API}/tickets/${RUN_TICKET}/activity-logs`));
    });

    test('subscribe_to_feature_request -> refused: nobody to subscribe', async () => {
      const result = await call('subscribe_to_feature_request', { ticketId: FR_ID, customerEmail: 'someone@elsewhere.test' }, unverified);

      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /not verified/);
      assert.equal(posts().length, 0);
    });

    test('without the run ticket header -> the run ticket is refused, honestly', async () => {
      const result = await call('create_feature_request', createArgs([RUN_TICKET]), scopedRequest(NO_CUSTOMER));

      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /not verified/);
      assert.equal(posts().length, 0);
    });
  });

  describe('verified customer', () => {
    const verified = scopedRequest(CUSTOMER, RUN_TICKET);

    test('create_feature_request linking the run ticket -> filed with the scoped contact', async () => {
      const result = await call('create_feature_request', createArgs([RUN_TICKET]), verified);

      assert.equal(result.isError, undefined);
      assert.equal(posts()[0].body.customerEmail, 'customer@acme.test');
    });

    test('a feature request of others linked to the run ticket -> refused for reads and writes', async () => {
      for (const [name, args] of [
        ['get_ticket', { ticketId: LINKED_FR }],
        ['get_ticket_activity_log', { ticketId: LINKED_FR }],
        ['update_ticket', { ticketId: LINKED_FR, title: 'Renamed' }],
      ]) {
        const result = await call(name, args, verified);
        assert.equal(result.isError, true, name);
        assert.match(result.content[0].text, /different customer/, name);
      }
      assert.deepEqual(requests.filter((request) => request.url !== `${API}/tickets/${LINKED_FR}`), []);
    });

    test("another customer's conversation linked to the run ticket -> refused", async () => {
      const result = await call('get_ticket_activity_log', { ticketId: LINKED_OTHER }, verified);

      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /different customer/);
    });

    test("an unrelated ticket of another customer -> refused", async () => {
      const result = await call('create_feature_request', createArgs([OTHER]), verified);

      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /different customer/);
      assert.equal(posts().length, 0);
    });

    test('a run ticket header that is not a ticket id -> ignored', async () => {
      const result = await call('get_ticket_activity_log', { ticketId: OTHER }, scopedRequest(CUSTOMER, `${OTHER}, x`));

      assert.equal(result.isError, true);
    });
  });

  test('a run ticket header without a customer scope -> grants nothing beyond an unscoped call', () => {
    const creds = readCreds({ header: headersOf({ 'x-gleap-api-key': 'k', 'x-gleap-project-id': 'p', 'x-gleap-scope-ticket': RUN_TICKET }) });

    assert.equal(creds.sessionScope, undefined);
    assert.equal(creds.scopeTicket, undefined);
  });
});
