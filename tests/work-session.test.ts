// The four tools of a work session (reply_to_customer, answer_teammate, tell_team, ask_human) on the real endpoint:
// only a connection that names its session and the purpose `work` has them, each writes to that session's own route and
// no argument points it elsewhere, and the agent reads what Gleap did or why it refused.
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { gleapApi, startApp } from './support/app.js';

const SESSION = '64b0000000000000000000c1';
const OTHER_SESSION = '64b0000000000000000000c2';
const CARD = '64b0000000000000000000e1';
const API_KEY = 'work-session-test-key-51c2';
const credentials = { 'x-gleap-api-key': API_KEY, 'x-gleap-project-id': 'work-project' };
const workHeaders = { ...credentials, 'x-gleap-session-id': SESSION, 'x-gleap-session-purpose': 'work' };

const DECISION = { question: 'Refund the second charge?', facts: 'Two charges of $49.00 on 1 May, one subscription.', proposal: 'Refund one charge.', options: [
  { label: 'Refund one charge', leadsTo: 'The customer gets $49.00 back.' },
  { label: 'Keep both', leadsTo: 'I explain the two charges.' },
], recommended: 'Refund one charge' };
const TOOLS = [
  { name: 'reply_to_customer', route: 'reply', args: { text: 'Your export is ready.' }, answer: { status: 'sent', messageId: 'm1' } },
  { name: 'answer_teammate', route: 'answer-teammate', args: { text: 'The export failed on 3 May.' }, answer: { status: 'sent' } },
  { name: 'tell_team', route: 'team-note', args: { text: 'Cause: an expired token.' }, answer: { status: 'sent' } },
  { name: 'ask_human', route: 'ask-human', args: DECISION, answer: { status: 'waiting', cardId: CARD } },
];
const NAMES = TOOLS.map(({ name }) => name);

const app = await startApp();
after(() => app.close());
beforeEach(() => gleapApi.reset());

const withClient = async <T>(headers: Record<string, string>, use: (client: Client) => Promise<T>): Promise<T> => {
  const client = new Client({ name: 'work-session-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(app.mcpUrl), { requestInit: { headers } }));
  try {
    return await use(client);
  } finally {
    await client.close();
  }
};
const call = (name: string, args: Record<string, unknown>, headers: Record<string, string> = workHeaders): Promise<CallToolResult> =>
  withClient(headers, async (client) => CallToolResultSchema.parse(await client.callTool({ name, arguments: args })));
const listed = (headers: Record<string, string>) =>
  withClient(headers, async (client) => (await client.listTools()).tools.map((tool) => tool.name).filter((name) => NAMES.includes(name)));
const textOf = (result: CallToolResult) => result.content.map((item) => (item.type === 'text' ? item.text : '')).join('\n');

describe('who has the tools', () => {
  test('a work session lists all four', async () => {
    assert.deepEqual((await listed(workHeaders)).sort(), [...NAMES].sort());
  });

  const others: Array<[string, Record<string, string>]> = [
    ['a connection without a session', credentials],
    ['a coding session that is no work session', { ...credentials, 'x-gleap-session-id': SESSION }],
    ['a session of another purpose', { ...workHeaders, 'x-gleap-session-purpose': 'fix' }],
    ['the purpose without a session', { ...credentials, 'x-gleap-session-purpose': 'work' }],
    ['the purpose with a session id that is none', { ...workHeaders, 'x-gleap-session-id': '../tickets' }],
    ['a customer-scoped run', { ...workHeaders, 'x-gleap-scope-session': '64f0c0ffee0000000000c0de' }],
  ];
  for (const [who, headers] of others) {
    test(`${who} neither lists nor reaches them`, async () => {
      assert.deepEqual(await listed(headers), []);
      for (const { name, args } of TOOLS) assert.equal((await call(name, args, headers)).isError, true, name);
      assert.deepEqual(gleapApi.requests, []);
    });
  }
});

describe('what each tool sends', () => {
  for (const { name, route, args, answer } of TOOLS) {
    test(`${name} posts to its own session's ${route} route, also when an argument names another session`, async () => {
      gleapApi.answerWith(() => ({ status: 200, data: answer }));
      const result = await call(name, { ...args, sessionId: OTHER_SESSION, ticketId: OTHER_SESSION, id: OTHER_SESSION });
      assert.notEqual(result.isError, true, textOf(result));
      assert.equal(gleapApi.requests.length, 1);
      const [request] = gleapApi.requests;
      assert.equal(request.method, 'POST');
      assert.equal(request.url, `${process.env.GLEAP_API_BASE}/gleapcode/sessions/${SESSION}/work/${route}`);
      assert.deepEqual(request.body, args);
      assert.equal(request.headers['x-gleap-session-id'], SESSION);
    });
  }

  test('ask_human without a proposal and a recommendation sends none', async () => {
    gleapApi.answerWith(() => ({ status: 200, data: { status: 'waiting', cardId: CARD } }));
    const { question, facts, options } = DECISION;
    await call('ask_human', { question, facts, options });
    assert.deepEqual(gleapApi.requests[0].body, { question, facts, options });
  });

  test('ask_human hands the ticket over without answers to pick from', async () => {
    gleapApi.answerWith(() => ({ status: 200, data: { status: 'handed_over' } }));
    const { question, facts } = DECISION;
    await call('ask_human', { question, facts, customerWantsPerson: true });
    assert.deepEqual(gleapApi.requests[0].body, { question, facts, customerWantsPerson: true });
  });

  const [first] = DECISION.options;
  const unanswerable: Array<[string, Record<string, unknown>]> = [
    ['no options', { options: undefined, recommended: undefined }],
    ['one option', { options: [first], recommended: undefined }],
    ['the same option twice', { options: [first, { ...first, label: 'refund ONE charge' }] }],
    ['a recommendation that is no option', { recommended: 'Refund everything' }],
  ];
  for (const [what, args] of unanswerable) {
    test(`ask_human with ${what} is refused before calling Gleap`, async () => {
      const result = await call('ask_human', { ...DECISION, ...args });
      assert.equal(result.isError, true);
      assert.deepEqual(gleapApi.requests, []);
    });
  }
});

describe('what the agent reads', () => {
  test('a sent reply and a drafted one read differently: a drafted one waits for a person', async () => {
    gleapApi.answerWith(() => ({ status: 200, data: { status: 'sent', messageId: 'm1' } }));
    const sent = await call('reply_to_customer', { text: 'Hello' });
    gleapApi.answerWith(() => ({ status: 200, data: { status: 'drafted', cardId: CARD } }));
    const drafted = await call('reply_to_customer', { text: 'Hello' });
    assert.doesNotMatch(textOf(sent), /not sent|draft/i);
    assert.match(textOf(drafted), /not sent yet/i);
    assert.match(textOf(drafted), /person/i);
    // Claude Code reads only the structured part of a result.
    assert.match(String(drafted.structuredContent?.message), /not sent yet/i);
    assert.equal(drafted.structuredContent?.status, 'drafted');
    assert.equal(drafted.structuredContent?.cardId, CARD);
  });

  for (const { name, args } of TOOLS) {
    test(`${name}: a refusal is an error with Gleap's reason and code`, async () => {
      const error = { statusCode: 403, code: 'not_a_work_session', message: 'This session has no customer to write to.' };
      gleapApi.answerWith(() => ({ status: 403, data: { error } }));
      const result = await call(name, args);
      assert.equal(result.isError, true);
      assert.match(textOf(result), /This session has no customer to write to\./);
      assert.match(JSON.stringify(result.structuredContent), /not_a_work_session/);
      assert.ok(!JSON.stringify(result).includes(API_KEY));
    });

    test(`${name}: an answer without a known status never reads as done`, async () => {
      gleapApi.answerWith(() => ({ status: 200, data: {} }));
      assert.equal((await call(name, args)).isError, true);
    });

    test(`${name}: empty input is refused before calling Gleap`, async () => {
      const [field] = Object.keys(args);
      assert.equal((await call(name, { ...args, [field]: '' })).isError, true);
      assert.deepEqual(gleapApi.requests, []);
    });
  }
});
