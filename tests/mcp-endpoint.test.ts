// The MCP endpoint over HTTP, as a client reaches it: the real Express app of src/index.ts on a free port, with the
// Gleap API and Gleap's OAuth server (its JWKS and client registry) as stubs in this process.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, beforeEach, describe, test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { exportJWK, generateKeyPair, type KeyLike, SignJWT } from 'jose';

import { gleapApi, startApp } from './support/app.js';
import { sampleArgs, type JsonSchema } from './support/sampleArgs.js';

const RESOURCE = 'https://mcp.gleap.test/mcp';
const RESOURCE_METADATA = 'https://mcp.gleap.test/.well-known/oauth-protected-resource/mcp';
const API_KEY = 'endpoint-test-key-77ab';
const CHATGPT_CLIENT = 'chatgpt-connector-client';
const KEY_ID = 'test-signing-key';

const signingKey = await generateKeyPair('RS256');
const strangerKey = await generateKeyPair('RS256');
const publicJwk = { ...(await exportJWK(signingKey.publicKey)), kid: KEY_ID, alg: 'RS256', use: 'sig' };

// Gleap's OAuth server as far as this server asks it: the keys tokens are signed with, and who a client is.
const authServer = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  if (req.url === '/.well-known/jwks.json') return void res.end(JSON.stringify({ keys: [publicJwk] }));
  if (req.url === `/oauth/register/${CHATGPT_CLIENT}`) {
    return void res.end(JSON.stringify({ client_id: CHATGPT_CLIENT, redirect_uris: ['https://chatgpt.com/connector/oauth/abc123'] }));
  }
  res.statusCode = 404;
  res.end('{}');
});
authServer.listen(0, '127.0.0.1');
await once(authServer, 'listening');
const authAddress = authServer.address();
if (!authAddress || typeof authAddress === 'string') throw new Error('the OAuth stub has no port');
const ISSUER = `http://127.0.0.1:${authAddress.port}`;

process.env.GLEAP_AUTH_ISSUER = ISSUER;
process.env.GLEAP_JWKS_URI = `${ISSUER}/.well-known/jwks.json`;
process.env.MCP_SERVER_URL = RESOURCE;
process.env.MCP_JSON_BODY_LIMIT = '64kb';
// What one of Gleap's own services proves itself to the API with (the Server's INTERNAL_PROXY_SECRET).
const PROXY_SECRET = 'endpoint-test-proxy-secret-0123456789abcdef';
process.env.INTERNAL_PROXY_SECRET = PROXY_SECRET;
const app = await startApp();
const { isClassifiedTool } = await import('../src/utils/personalDataTools.js');

after(async () => {
  await app.close();
  authServer.close();
});
beforeEach(() => gleapApi.reset());

type TokenOptions = { claims?: Record<string, unknown>; key?: KeyLike; audience?: string; expiresAt?: number };
const tokenFor = ({ claims = {}, key = signingKey.privateKey, audience = RESOURCE, expiresAt }: TokenOptions = {}) =>
  new SignJWT({ project_id: 'oauth-project', api_key: API_KEY, scope: '', client_id: 'claude-client', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setSubject('user-1')
    .setIssuedAt()
    .setExpirationTime(expiresAt ?? '5m')
    .sign(key);

const apiKeyHeaders = (projectId = 'header-project') => ({ 'x-gleap-api-key': API_KEY, 'x-gleap-project-id': projectId });
const LIST_TOOLS = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
const post = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(app.mcpUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const connect = async (headers: Record<string, string>) => {
  const client = new Client({ name: 'endpoint-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(app.mcpUrl), { requestInit: { headers } }));
  return client;
};
const callText = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
  return { result, text: result.content.map((item) => (item.type === 'text' ? item.text : '')).join('\n') };
};

describe('HTTP', () => {
  test('GET /health answers ok', async () => {
    const response = await fetch(`${app.origin}/health`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'ok');
  });

  test('GET /favicon.ico answers the Gleap icon without credentials, for directory listings that show the server favicon', async () => {
    const response = await fetch(`${app.origin}/favicon.ico`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^image\//);
    const icon = new Uint8Array(await response.arrayBuffer());
    assert.deepEqual([...icon.subarray(0, 4)], [0, 0, 1, 0], 'an ICO file starts with 00 00 01 00');
  });

  test('a request without credentials gets 401 and where to sign in', async () => {
    const response = await post(LIST_TOOLS);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), `Bearer resource_metadata="${RESOURCE_METADATA}"`);
    assert.deepEqual(gleapApi.requests, []);
  });

  test('an API key without a project is no credential', async () => {
    const response = await post(LIST_TOOLS, { 'x-gleap-api-key': API_KEY });
    assert.equal(response.status, 401);
  });

  test('the protected resource metadata names this resource and Gleap as its authorization server', async () => {
    const metadata = await (await fetch(`${app.origin}/.well-known/oauth-protected-resource/mcp`)).json();
    assert.equal(metadata.resource, RESOURCE);
    assert.deepEqual(metadata.authorization_servers, [ISSUER]);
  });

  test('the protected resource metadata is also served at the host root, for clients that leave out the resource path', async () => {
    const response = await fetch(`${app.origin}/.well-known/oauth-protected-resource`);
    assert.equal(response.status, 200);
    const metadata = await response.json();
    assert.equal(metadata.resource, RESOURCE);
    assert.deepEqual(metadata.authorization_servers, [ISSUER]);
  });

  test('a client in a browser may read where to sign in from the 401', async () => {
    const response = await post(LIST_TOOLS, { origin: 'https://client.example' });
    assert.equal(response.status, 401);
    const exposed = (response.headers.get('access-control-expose-headers') ?? '').toLowerCase().split(/\s*,\s*/);
    assert.ok(exposed.includes('www-authenticate'), `exposed headers: ${exposed.join(', ')}`);
  });

  test('the authorization server metadata points at Gleap with PKCE', async () => {
    const metadata = await (await fetch(`${app.origin}/.well-known/oauth-authorization-server`)).json();
    assert.equal(metadata.issuer, ISSUER);
    assert.equal(metadata.token_endpoint, `${ISSUER}/oauth/token`);
    assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  });

  for (const method of ['GET', 'DELETE']) {
    test(`${method} gets 405: a stateless server has no stream and no session`, async () => {
      const response = await fetch(app.mcpUrl, { method, headers: apiKeyHeaders() });
      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'POST');
    });
  }

  test('a malformed JSON body gets a JSON-RPC error', async () => {
    const response = await post('{"jsonrpc":', apiKeyHeaders());
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, -32600);
  });

  test('a large JSON-RPC batch is refused before auth, quickly', async () => {
    const batch = Array.from({ length: 2_000 }, () => ({ method: 'tools/call' }));
    const started = Date.now();
    const response = await post(batch);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, -32600);
    assert.ok(Date.now() - started < 1_000, `took ${Date.now() - started} ms`);
  });

  test('a body over MCP_JSON_BODY_LIMIT gets 413 with the limit', async () => {
    const response = await post({ ...LIST_TOOLS, params: { padding: 'x'.repeat(70_000) } }, apiKeyHeaders());
    assert.equal(response.status, 413);
    assert.match((await response.json()).error.message, /64kb/);
  });
});

describe('API key headers', () => {
  test('a client initializes, lists and calls tools against its project', async () => {
    const client = await connect(apiKeyHeaders());
    assert.equal(client.getServerVersion()?.name, 'gleap-mcp');
    assert.match(client.getInstructions() ?? '', /report_progress/);
    const { tools } = await client.listTools();
    assert.ok(tools.some((tool) => tool.name === 'get_teams'));

    gleapApi.answerWith(() => ({ status: 200, data: [{ _id: 'team-1', name: 'Support' }] }));
    const { result, text } = await callText(client, 'get_teams');
    assert.notEqual(result.isError, true);
    assert.match(text, /Support/);
    assert.equal(gleapApi.requests.length, 1);
    assert.equal(gleapApi.requests[0].url, `${process.env.GLEAP_API_BASE}/teams`);
    assert.equal(gleapApi.requests[0].headers.authorization, `Bearer ${API_KEY}`);
    assert.equal(gleapApi.requests[0].headers.project, 'header-project');
    await client.close();
  });

  test("the instructions match the Server's rule: a coding session never writes to the customer, Operator does", async () => {
    const client = await connect(apiKeyHeaders());
    const instructions = client.getInstructions() ?? '';
    await client.close();
    assert.doesNotMatch(instructions, /never refuses your writes/);
    // Every coding session, a code fix Gleap started or a person's own app: Gleap refuses its customer reply.
    assert.match(instructions, /coding agent never writes to the customer/i);
    assert.match(instructions, /customerLine[^\n]*Operator/);
    assert.doesNotMatch(instructions, /send what they approved with send_message/);
    // The fix messages are not sent any more: Operator tells the customer about the PR and the release.
    assert.match(instructions, /pass no customerUpdateMessage or customerShipMessage/);
  });

  test('concurrent clients each get their own project, never another one', async () => {
    gleapApi.answerWith((request) => ({ status: 200, data: [{ _id: request.headers.project, name: `team of ${request.headers.project}` }] }));
    const projects = Array.from({ length: 12 }, (_, i) => `project-${i}`);
    const answers = await Promise.all(
      projects.map(async (project) => {
        const client = await connect(apiKeyHeaders(project));
        const { text } = await callText(client, 'get_teams');
        await client.close();
        return { project, text };
      })
    );
    for (const { project, text } of answers) {
      assert.match(text, new RegExp(`team of ${project}\\b`));
      assert.equal(text.match(/team of project-\d+/g)?.length, 1);
    }
  });
});

describe('OAuth bearer tokens', () => {
  test('a valid token reaches Gleap with the API key it carries, never with the token', async () => {
    const token = await tokenFor();
    const client = await connect({ authorization: `Bearer ${token}` });
    await callText(client, 'get_teams');
    await client.close();
    assert.equal(gleapApi.requests.length, 1);
    assert.equal(gleapApi.requests[0].headers.authorization, `Bearer ${API_KEY}`);
    assert.equal(gleapApi.requests[0].headers.project, 'oauth-project');
    assert.ok(!JSON.stringify(gleapApi.requests).includes(token));
  });

  test('accepts a token without a resource, which names the issuer as its audience', async () => {
    const client = await connect({ authorization: `Bearer ${await tokenFor({ audience: ISSUER })}` });
    await callText(client, 'get_teams');
    await client.close();
    assert.equal(gleapApi.requests.length, 1);
    assert.equal(gleapApi.requests[0].headers.authorization, `Bearer ${API_KEY}`);
    assert.equal(gleapApi.requests[0].headers.project, 'oauth-project');
  });

  const refused: Array<[string, () => Promise<string>]> = [
    ['a token for another resource', () => tokenFor({ audience: 'https://elsewhere.test/mcp' })],
    ['an expired token', () => tokenFor({ expiresAt: Math.floor(Date.now() / 1000) - 120 })],
    ['a token signed with another key', () => tokenFor({ key: strangerKey.privateKey })],
    ['a token without the project claims', () => tokenFor({ claims: { project_id: undefined, api_key: undefined } })],
    ['a token that is no JWT', async () => 'not-a-jwt'],
  ];
  for (const [name, token] of refused) {
    test(`refuses ${name} with 401 invalid_token, before calling Gleap`, async () => {
      const response = await post(LIST_TOOLS, { authorization: `Bearer ${await token()}` });
      assert.equal(response.status, 401);
      assert.match(response.headers.get('www-authenticate') ?? '', /error="invalid_token"/);
      assert.deepEqual(gleapApi.requests, []);
    });
  }

  test('ChatGPT lists at most 128 tools and still calls the others by name', async () => {
    const everyone = await connect(apiKeyHeaders());
    const all = (await everyone.listTools()).tools.map((tool) => tool.name);
    await everyone.close();

    const chatGpt = await connect({ authorization: `Bearer ${await tokenFor({ claims: { client_id: CHATGPT_CLIENT } })}` });
    const listed = new Set((await chatGpt.listTools()).tools.map((tool) => tool.name));
    assert.ok(listed.size <= 128, `ChatGPT lists ${listed.size} tools; OpenAI refuses more than 128`);
    const hidden = all.find((name) => !listed.has(name));
    assert.ok(hidden, 'ChatGPT leaves tools out');
    const { text } = await callText(chatGpt, hidden);
    assert.doesNotMatch(text, /not found|unknown tool/i);
    await chatGpt.close();
  });
});

describe('a connection that hides personal data', () => {
  const TICKET_ID = '6acd60b0e0cc20ae1f21ea10';
  const CONTACT_ID = '6acd609dbadbf99395c76a7f';
  const EMAIL = 'dom@studio.test';
  const PHONE = '+43 660 1234567';
  const NAME = 'Dom Player';
  const ticket = () => ({
    id: TICKET_ID,
    bugId: 143790,
    type: 'BUG',
    title: 'Crash on level 3',
    status: 'OPEN',
    description: `The game crashes. Reach me at ${EMAIL} or ${PHONE}.`,
    formData: { reportedBy: EMAIL, description: 'Crash on level 3' },
    customData: { playerId: 'player-8812' },
    session: { _id: CONTACT_ID, id: CONTACT_ID, name: NAME, email: EMAIL, userId: 'player-8812', lang: 'de', gleapId: 'a'.repeat(32) },
  });
  const answerLikeGleap = () =>
    gleapApi.answerWith((request) => {
      if (request.url.includes('/tickets/')) return { status: 200, data: ticket() };
      if (request.url.endsWith('/projects/ticket-types')) return { status: 200, data: { ticketTypes: [] } };
      if (request.url.includes('/knowledge') || request.url.includes('/search')) {
        return { status: 200, data: { results: [{ title: 'Contact us', content: 'Write to support@studio.test' }] } };
      }
      return { status: 200, data: {} };
    });
  const hiding = async (headers: Record<string, string> = {}) =>
    connect({ authorization: `Bearer ${await tokenFor({ claims: { hide_personal_data: true } })}`, ...headers });
  const personal = (text: string) => text.includes(EMAIL) || text.includes(PHONE) || text.includes(NAME) || text.includes('player-8812');

  test('a ticket leaves with the contact as an id and without email, phone number, name or user id', async () => {
    answerLikeGleap();
    const client = await hiding();
    const { result, text } = await callText(client, 'get_ticket', { ticketId: TICKET_ID });
    await client.close();
    assert.notEqual(result.isError, true);
    assert.equal(personal(JSON.stringify(result)), false, text);
    assert.deepEqual(result.structuredContent?.session, { id: CONTACT_ID, lang: 'de' });
    assert.equal(result.structuredContent?.bugId, 143790);
    assert.equal(result.structuredContent?.title, 'Crash on level 3');
    assert.equal(result.structuredContent?.description, 'The game crashes. Reach me at [email] or [phone].');
  });

  test('a tool that exists to show people is refused before it calls Gleap', async () => {
    answerLikeGleap();
    const client = await hiding();
    for (const [name, args] of [
      ['get_contact', { contactId: CONTACT_ID }],
      ['search_contacts', { searchTerm: 'dom' }],
      ['get_ticket_screenshot', { ticketId: TICKET_ID }],
    ] as const) {
      const { result, text } = await callText(client, name, args);
      assert.equal(result.isError, true, name);
      assert.match(text, /personal data is hidden/i, name);
    }
    await client.close();
    assert.deepEqual(gleapApi.requests, []);
  });

  test('tools/list leaves those tools out and keeps the ticket tools', async () => {
    const client = await hiding();
    const listed = new Set((await client.listTools()).tools.map((tool) => tool.name));
    await client.close();
    for (const name of ['search_contacts', 'get_contact', 'get_companies', 'get_survey_responses', 'get_ticket_screenshot']) {
      assert.equal(listed.has(name), false, `${name} is listed`);
    }
    for (const name of ['get_ticket', 'send_message', 'search_tickets', 'get_help_center_article']) {
      assert.equal(listed.has(name), true, `${name} is not listed`);
    }
  });

  test("the team's own content is not scanned: an article keeps its support address", async () => {
    answerLikeGleap();
    const client = await hiding();
    const { text } = await callText(client, 'search_knowledgebase', { query: 'contact' });
    await client.close();
    assert.match(text, /support@studio\.test/);
  });

  test('the server instructions tell the model that personal data is hidden', async () => {
    const client = await hiding();
    assert.match(client.getInstructions() ?? '', /personal data is hidden/i);
    await client.close();
    const open = await connect({ authorization: `Bearer ${await tokenFor()}` });
    assert.doesNotMatch(open.getInstructions() ?? '', /personal data is hidden/i);
    await open.close();
  });

  test('the ticket prompts carry the same masked ticket', async () => {
    answerLikeGleap();
    const client = await hiding();
    const prompt = await client.getPrompt({ name: 'fix_ticket', arguments: { ticket: '#143790' } });
    await client.close();
    const text = JSON.stringify(prompt.messages);
    assert.equal(personal(text), false, text);
    assert.match(text, /Crash on level 3/);
  });

  test('new customer messages of a coding session are scanned on every tool', async () => {
    gleapApi.answerWith(() => ({ status: 200, data: { newCustomerMessages: [{ at: '2026-12-09T10:30:00.000Z', text: `Any news? ${EMAIL}` }] } }));
    const client = await hiding({ 'x-gleap-session-id': '64f0c0ffee0000000000c0de' });
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'create_snippet');
    assert.ok(tool);
    const { result, text } = await callText(client, 'create_snippet', sampleArgs(tool.inputSchema as JsonSchema, 'create_snippet'));
    await client.close();
    assert.match(text, /Any news\? \[email\]/);
    assert.equal(JSON.stringify(result).includes(EMAIL), false, text);
  });

  test('without the claim, and with an API key, a ticket leaves as before', async () => {
    for (const headers of [{ authorization: `Bearer ${await tokenFor()}` }, apiKeyHeaders()]) {
      answerLikeGleap();
      const client = await connect(headers);
      const { result } = await callText(client, 'get_ticket', { ticketId: TICKET_ID });
      const contact = await callText(client, 'get_contact', { contactId: CONTACT_ID });
      const listed = (await client.listTools()).tools.map((tool) => tool.name);
      await client.close();
      const { gleapId: _widgetCredential, ...contactAsBefore } = ticket().session;
      assert.deepEqual(result.structuredContent?.session, contactAsBefore);
      assert.match(String(result.structuredContent?.description), new RegExp(EMAIL));
      assert.notEqual(contact.result.isError, true);
      assert.ok(listed.includes('search_contacts'));
    }
  });

  test('a grant with several projects hides personal data in every one of them', async () => {
    answerLikeGleap();
    const projects = [
      { id: 'main-project', name: 'Main', api_key: API_KEY },
      { id: 'other-project', name: 'Other', api_key: API_KEY },
      { id: 'free-project', name: 'Free', error: 'plan' },
    ];
    const claims = { project_id: 'main-project', projects, hide_personal_data: true };
    const client = await connect({ authorization: `Bearer ${await tokenFor({ claims })}` });
    const listed = (await client.listTools()).tools.map((tool) => tool.name);
    for (const projectId of ['main-project', 'other-project']) {
      const hidden = await callText(client, 'get_ticket', { ticketId: TICKET_ID, projectId });
      assert.equal(personal(JSON.stringify(hidden.result)), false, hidden.text);
      assert.deepEqual(hidden.result.structuredContent?.session, { id: CONTACT_ID, lang: 'de' });
      const contact = await callText(client, 'get_contact', { contactId: CONTACT_ID, projectId });
      assert.equal(contact.result.isError, true);
      assert.match(contact.text, /personal data is hidden/i);
    }
    await client.close();
    assert.equal(listed.includes('get_contact'), false, 'a project without a key does not bring the refused tools back');
    assert.ok(listed.includes('get_ticket'));
  });

  // The API does not mask, so Gleap marks the key of a hiding connection and accepts it only with this secret.
  const secretsSent = () => gleapApi.requests.map((request) => request.headers['x-gleap-proxy-secret']);
  const markedKey = () =>
    new SignJWT({ id: 'delegate-1', projectId: 'oauth-project', userType: 'service_account', hidePersonalData: true })
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('a-secret-only-the-gleap-api-knows'));

  test('its calls to Gleap prove they come from this server; other connections never send the secret', async () => {
    answerLikeGleap();
    const client = await hiding();
    await callText(client, 'get_ticket', { ticketId: TICKET_ID });
    await callText(client, 'get_teams');
    await client.close();
    assert.ok(gleapApi.requests.length >= 2);
    assert.deepEqual([...new Set(secretsSent())], [PROXY_SECRET]);

    for (const headers of [{ authorization: `Bearer ${await tokenFor()}` }, apiKeyHeaders()]) {
      gleapApi.reset();
      answerLikeGleap();
      const open = await connect(headers);
      await callText(open, 'get_ticket', { ticketId: TICKET_ID });
      await open.close();
      assert.ok(gleapApi.requests.length >= 1);
      assert.deepEqual([...new Set(secretsSent())], [undefined]);
    }
  });

  test('a key that carries the mark hides, also when it comes in by header', async () => {
    answerLikeGleap();
    const key = await markedKey();
    const client = await connect({ 'x-gleap-api-key': key, 'x-gleap-project-id': 'oauth-project' });
    const ticket = await callText(client, 'get_ticket', { ticketId: TICKET_ID });
    const contact = await callText(client, 'get_contact', { contactId: CONTACT_ID });
    const listed = (await client.listTools()).tools.map((tool) => tool.name);
    await client.close();
    assert.equal(personal(JSON.stringify(ticket.result)), false, ticket.text);
    assert.equal(contact.result.isError, true);
    assert.equal(listed.includes('get_contact'), false);
    assert.deepEqual([...new Set(secretsSent())], [PROXY_SECRET]);
    assert.equal(gleapApi.requests[0].headers.authorization, `Bearer ${key}`);
  });

  test('a token whose key carries the mark hides, also without the claim at its top', async () => {
    answerLikeGleap();
    const client = await connect({ authorization: `Bearer ${await tokenFor({ claims: { api_key: await markedKey() } })}` });
    const ticket = await callText(client, 'get_ticket', { ticketId: TICKET_ID });
    await client.close();
    assert.equal(personal(JSON.stringify(ticket.result)), false, ticket.text);
  });

  // Gleap's own texts name the customer: Kai's replies ("…, Dom."), its findings, the AI summary.
  describe("the contact's name in texts", () => {
    const named = () => ({
      ...ticket(),
      aiSummary: 'Dom Player says the game crashes on level 3.',
      kaiSupportFinding: { description: 'Customer Dom reports a crash since the update.' },
    });
    const messages = () => ({
      results: [
        { id: 'm1', type: 'TEXT', session: CONTACT_ID, comment: 'The game crashes on level 3.' },
        { id: 'm2', type: 'TEXT', bot: true, comment: "I'm sorry about the crash, Dom. I've passed this to a teammate." },
      ],
    });
    const answerWithNames = () =>
      gleapApi.answerWith((request) => {
        if (request.url.endsWith('/messages')) return { status: 200, data: messages() };
        if (request.url.endsWith('/tickets')) return { status: 200, data: { tickets: [named()] } };
        if (request.url.includes('/tickets/')) return { status: 200, data: named() };
        if (request.url.endsWith('/projects/ticket-types')) return { status: 200, data: { ticketTypes: [] } };
        return { status: 200, data: {} };
      });
    const ticketReads = () => gleapApi.requests.filter((request) => request.method === 'GET' && request.url.endsWith(`/tickets/${TICKET_ID}`));

    test('a ticket: its summary and Kai\'s finding lose the name', async () => {
      answerWithNames();
      const client = await hiding();
      const { result, text } = await callText(client, 'get_ticket', { ticketId: TICKET_ID });
      await client.close();
      assert.equal(/\bDom\b|Player/.test(JSON.stringify(result)), false, text);
      assert.equal(result.structuredContent?.aiSummary, '[name] says the game crashes on level 3.');
      assert.equal(ticketReads().length, 1, 'the name came with the ticket: no second read');
    });

    test('a ticket list: the summaries lose the names of their contacts', async () => {
      answerWithNames();
      const client = await hiding();
      const { result, text } = await callText(client, 'find_tickets', { limit: 5 });
      await client.close();
      assert.notEqual(result.isError, true, text);
      assert.match(text, /\[name\] says the game crashes/);
      assert.equal(/\bDom\b|Player/.test(JSON.stringify(result)), false, text);
    });

    test('the messages of a ticket: Kai\'s reply loses the name, which one more ticket read tells', async () => {
      answerWithNames();
      const client = await hiding();
      const { result, text } = await callText(client, 'get_ticket_messages', { ticketId: TICKET_ID });
      await client.close();
      assert.notEqual(result.isError, true, text);
      assert.match(text, /sorry about the crash, \[name\]\./);
      assert.equal(/\bDom\b/.test(JSON.stringify(result)), false, text);
      assert.equal(ticketReads().length, 1, 'one read of the ticket for the name');
    });

    test('a ticket list: a name is replaced in its own ticket, not in the others', async () => {
      const OTHER_TICKET = '6acd60b0e0cc20ae1f21ea11';
      gleapApi.answerWith((request) => {
        if (request.url.endsWith('/tickets')) {
          return {
            status: 200,
            data: {
              tickets: [
                { ...ticket(), aiSummary: 'Dom asks about the Harper update.' },
                { ...ticket(), id: OTHER_TICKET, bugId: 143791, aiSummary: 'Harper cannot log in; Dom from support helped.', session: { _id: 's2', name: 'Harper Lane', lang: 'en' } },
              ],
            },
          };
        }
        return { status: 200, data: { ticketTypes: [] } };
      });
      const client = await hiding();
      const { result, text } = await callText(client, 'find_tickets', { limit: 5 });
      await client.close();
      assert.notEqual(result.isError, true, text);
      assert.match(text, /\[name\] asks about the Harper update\./);
      assert.match(text, /\[name\] cannot log in; Dom from support helped\./);
    });

    test('a ticket whose contact has no name is read once, not twice', async () => {
      gleapApi.answerWith((request) => {
        if (request.url.includes('/tickets/')) return { status: 200, data: { ...ticket(), session: { _id: CONTACT_ID, name: '', lang: 'en' } } };
        return { status: 200, data: { ticketTypes: [] } };
      });
      const client = await hiding();
      const { result, text } = await callText(client, 'get_ticket', { ticketId: TICKET_ID });
      await client.close();
      assert.notEqual(result.isError, true, text);
      assert.equal(ticketReads().length, 1);
    });

    test('the read for the name is one quick attempt: a failing API does not hold the result back', async () => {
      gleapApi.answerWith((request) => {
        if (request.url.endsWith('/messages')) return { status: 200, data: messages() };
        if (request.url.includes('/tickets/')) return { status: 503, data: { message: 'busy' } };
        return { status: 200, data: {} };
      });
      const client = await hiding();
      const started = Date.now();
      const { result, text } = await callText(client, 'get_ticket_messages', { ticketId: TICKET_ID });
      await client.close();
      assert.notEqual(result.isError, true, text);
      assert.match(text, /The game crashes on level 3\./);
      assert.equal(ticketReads().length, 1, 'no retry of the read for the name');
      assert.ok(Date.now() - started < 1_500, 'the result waited for retries');
    });

    test('new customer messages of a coding session lose the name of the ticket\'s contact too', async () => {
      gleapApi.answerWith((request) => {
        if (request.url.includes('/tickets/') && request.method === 'GET') return { status: 200, data: named() };
        return { status: 200, data: { newCustomerMessages: [{ at: '2026-12-09T10:30:00.000Z', text: 'Thanks! Dom Player' }] } };
      });
      const client = await hiding({ 'x-gleap-session-id': '64f0c0ffee0000000000c0de' });
      const { result, text } = await callText(client, 'send_message', { ticketId: TICKET_ID, text: 'We are on it.' });
      await client.close();
      assert.match(text, /New customer messages/);
      assert.equal(/\bDom\b|Player/.test(JSON.stringify(result)), false, text);
      assert.match(text, /Thanks! \[name\]/);
    });

    test('the server instructions name the new placeholders', async () => {
      const client = await hiding();
      assert.match(client.getInstructions() ?? '', /\[name\].*\[user id\]/s);
      await client.close();
    });

    test('a connection that does not hide: the same texts as before, and no extra read', async () => {
      answerWithNames();
      const client = await connect({ authorization: `Bearer ${await tokenFor()}` });
      const { text } = await callText(client, 'get_ticket_messages', { ticketId: TICKET_ID });
      await client.close();
      assert.match(text, /sorry about the crash, Dom\./);
      assert.equal(ticketReads().length, 0);
    });
  });

  test('every tool has a class, so a new tool cannot leak by being forgotten', async () => {
    const client = await connect(apiKeyHeaders());
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    await client.close();
    const unclassified = names.filter((name) => !isClassifiedTool(name));
    assert.deepEqual(unclassified, [], 'add each of these to one list in src/utils/personalDataTools.ts');
  });
});

describe('coding_task: the coding-agent tools as one listed tool for ChatGPT', () => {
  const TASK_ID = '6acd60b0e0cc20ae1f21ea77';
  const SESSION_ID = '6acd60b0e0cc20ae1f21ea78';
  const chatGptHeaders = async () => ({ authorization: `Bearer ${await tokenFor({ claims: { client_id: CHATGPT_CLIENT } })}` });
  // With the session a call names: Gleap ties a write to its coding session by this header.
  const sent = () => gleapApi.requests.map(({ method, url, body, headers }) => ({ method, url, body, session: headers['x-gleap-session-id'] }));

  test('ChatGPT lists it, with the coding tools it stands for left out; other clients do not list it', async () => {
    const chatGpt = await connect(await chatGptHeaders());
    const listed = (await chatGpt.listTools()).tools.map((tool) => tool.name);
    await chatGpt.close();
    assert.ok(listed.includes('coding_task'));
    assert.ok(!listed.includes('take_task'));
    assert.ok(listed.length <= 128, `ChatGPT lists ${listed.length} tools; OpenAI refuses more than 128`);

    const everyone = await connect(apiKeyHeaders());
    const all = (await everyone.listTools()).tools.map((tool) => tool.name);
    await everyone.close();
    assert.ok(!all.includes('coding_task'));
    assert.ok(all.includes('take_task'));
  });

  test('each action sends what its own tool sends', async () => {
    const chatGpt = await connect(await chatGptHeaders());
    const pairs: [string, string, Record<string, unknown>][] = [
      ['list', 'list_tasks', {}],
      ['take', 'take_task', { id: TASK_ID, harness: 'codex' }],
      ['brief', 'get_session_brief', { sessionId: SESSION_ID }],
      ['plan', 'update_plan', { sessionId: SESSION_ID, items: [{ content: 'Find the cause', status: 'in_progress' }] }],
      ['progress', 'report_progress', { sessionId: SESSION_ID, status: 'working', message: 'Reading the cart code.' }],
      ['finish', 'wrap_up', { sessionId: SESSION_ID, recap: 'The fix is in a pull request. Not verified in production.' }],
    ];
    for (const [action, tool, input] of pairs) {
      gleapApi.reset();
      const direct = await callText(chatGpt, tool, input);
      const directly = sent();
      gleapApi.reset();
      const through = await callText(chatGpt, 'coding_task', { action, input });
      assert.ok(directly.length > 0, `${tool} calls Gleap`);
      assert.deepEqual(sent(), directly, `${action} sends what ${tool} sends`);
      assert.equal(through.result.isError ?? false, direct.result.isError ?? false, `${action} ends as ${tool} does`);
      assert.equal(through.text, direct.text, `${action} answers as ${tool} does`);
      if (action === 'plan') assert.equal(directly[0].session, SESSION_ID, 'a write names its session');
    }
    await chatGpt.close();
  });

  test("a stopped session and the customer's new messages reach the agent through it as they do through the tool itself", async () => {
    const chatGpt = await connect(await chatGptHeaders());
    const input = { sessionId: SESSION_ID, status: 'working', message: 'Reading the cart code.' };
    const answers: Record<string, unknown>[] = [
      { success: true, stop: true },
      { success: true, newCustomerMessages: [{ text: 'It also happens on the iPad.', at: '2026-12-20T10:00:00.000Z' }] },
    ];
    for (const data of answers) {
      gleapApi.reset();
      gleapApi.answerWith(() => ({ status: 200, data }));
      const direct = await callText(chatGpt, 'report_progress', input);
      const through = await callText(chatGpt, 'coding_task', { action: 'progress', input });
      assert.deepEqual(through.result.structuredContent, direct.result.structuredContent);
      assert.equal(through.text, direct.text);
    }
    gleapApi.reset();
    gleapApi.answerWith(() => ({ status: 200, data: { success: true, stop: true } }));
    const stopped = await callText(chatGpt, 'coding_task', { action: 'progress', input });
    await chatGpt.close();
    assert.equal(stopped.result.structuredContent?.gleapStop, true);
    assert.match(stopped.text, /^STOP: /);
  });

  test('input an action does not take is refused before Gleap is called, and the answer names the fields', async () => {
    const chatGpt = await connect(await chatGptHeaders());
    const { result, text } = await callText(chatGpt, 'coding_task', { action: 'take', input: { id: 'not-an-id' } });
    await chatGpt.close();
    assert.equal(result.isError, true);
    assert.match(text, /id/);
    assert.deepEqual(gleapApi.requests, []);
  });

  test('help answers the input of every action without calling Gleap', async () => {
    const chatGpt = await connect(await chatGptHeaders());
    const { result } = await callText(chatGpt, 'coding_task', { action: 'help' });
    await chatGpt.close();
    assert.notEqual(result.isError, true);
    const actions = (result.structuredContent as { actions?: Record<string, { tool: string; input: { properties?: Record<string, unknown> } }> }).actions ?? {};
    assert.deepEqual(Object.keys(actions).sort(), ['brief', 'finish', 'list', 'plan', 'progress', 'result', 'take']);
    assert.equal(actions.take.tool, 'take_task');
    assert.ok(actions.take.input.properties && 'id' in actions.take.input.properties);
    assert.ok(actions.progress.input.properties && 'status' in actions.progress.input.properties);
    assert.deepEqual(gleapApi.requests, []);
  });

  test('a customer-scoped caller cannot use it', async () => {
    const scoped = await connect({ ...apiKeyHeaders(), 'x-gleap-scope-session': '64f0c0ffee0000000000c0de' });
    const { result } = await callText(scoped, 'coding_task', { action: 'take', input: { id: TASK_ID } });
    await scoped.close();
    assert.equal(result.isError, true);
    assert.deepEqual(gleapApi.requests.filter((request) => request.method !== 'GET'), []);
  });
});
