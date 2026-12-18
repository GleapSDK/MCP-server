// A coding session's first run: the client opens its MCP connection before the agent wrote `.gleap/session.json`, so
// its requests carry no x-gleap-session-id. Once a call on the connection named its session (its sessionId argument,
// or the session an agent route answered with), the connection's later writes go out for that session, as if the
// header were there. Only on that connection, only under the credentials that named it, and never over a header.
import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { gleapApi, startApp, type ApiRequest } from './support/app.js';

const app = await startApp();
after(() => app.close());
beforeEach(() => gleapApi.reset());

const SESSION = '64f0c0ffee0000000000abcd';
const OTHER_SESSION = '64f0c0ffee0000000000beef';
const API_KEY = 'connection-test-key-41cd';
const apiKeyHeaders = (projectId = 'project-a', apiKey = API_KEY) => ({ 'x-gleap-api-key': apiKey, 'x-gleap-project-id': projectId });

const connect = async (headers: Record<string, string>) => {
  const transport = new StreamableHTTPClientTransport(new URL(app.mcpUrl), { requestInit: { headers } });
  const client = new Client({ name: 'connection-test', version: '0.0.0' });
  await client.connect(transport);
  return { client, transport };
};

const reportWorking = (client: Client, target: { sessionId?: string; ticketId?: string }) =>
  client.callTool({ name: 'report_progress', arguments: { ...target, status: 'working', step: 'fixing', message: 'Fixing' } });

const sendNote = (client: Client) => client.callTool({ name: 'send_message', arguments: { ticketId: 't1', text: 'Checked it', isNote: true } });

/** The coding-session headers of the last write to the Gleap API. */
const lastWrite = (): { session?: string; explicit?: string } => {
  const write = gleapApi.requests.filter((request: ApiRequest) => request.method !== 'GET').at(-1);
  assert.ok(write, 'no write reached the Gleap API');
  return { session: write.headers['x-gleap-session-id'], explicit: write.headers['x-gleap-session-explicit'] };
};

/** A tool call over raw HTTP, as any client could send it: its own headers, any Mcp-Session-Id. */
const rawSendNote = (headers: Record<string, string>) =>
  fetch(app.mcpUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'send_message', arguments: { ticketId: 't1', text: 'Checked it', isNote: true } } }),
  }).then((response) => response.text());

describe('the session a connection named', () => {
  test('a session the agent named by its sessionId goes with the connection\'s later writes, as the header would', async () => {
    const { client } = await connect(apiKeyHeaders());
    await reportWorking(client, { sessionId: SESSION });
    await sendNote(client);
    await client.close();
    assert.deepEqual(lastWrite(), { session: SESSION, explicit: undefined });
  });

  test('a session an agent route answered with (the session file\'s id) goes with the later writes too', async () => {
    gleapApi.answerWith((request) =>
      request.url.includes('/gleapcode/sessions')
        ? { status: 200, data: { success: true, sessionId: SESSION, hook: { sessionId: SESSION, token: 'hook-token', apiBase: 'https://api.invalid' } } }
        : { status: 200, data: {} },
    );
    const { client } = await connect(apiKeyHeaders());
    await reportWorking(client, { ticketId: '#7' });
    await sendNote(client);
    await client.close();
    assert.deepEqual(lastWrite(), { session: SESSION, explicit: undefined });
  });

  test('another connection with the same credentials does not get it', async () => {
    const first = await connect(apiKeyHeaders());
    await reportWorking(first.client, { sessionId: SESSION });
    const second = await connect(apiKeyHeaders());
    await sendNote(second.client);
    await first.client.close();
    await second.client.close();
    assert.deepEqual(lastWrite(), { session: undefined, explicit: undefined });
  });

  test('another project or key on the same connection id does not get it', async () => {
    const { client, transport } = await connect(apiKeyHeaders());
    await reportWorking(client, { sessionId: SESSION });
    const connection = transport.sessionId;
    assert.ok(connection, 'the server gives every connection an Mcp-Session-Id');
    await client.close();

    await rawSendNote({ ...apiKeyHeaders('project-b'), 'mcp-session-id': connection });
    assert.deepEqual(lastWrite(), { session: undefined, explicit: undefined });
    await rawSendNote({ ...apiKeyHeaders('project-a', 'another-key-93fe'), 'mcp-session-id': connection });
    assert.deepEqual(lastWrite(), { session: undefined, explicit: undefined });
    await rawSendNote({ ...apiKeyHeaders(), 'mcp-session-id': connection });
    assert.deepEqual(lastWrite(), { session: SESSION, explicit: undefined }, 'the same credentials on the connection still get it');
  });

  test('the connection\'s x-gleap-session-id header wins over a session named earlier', async () => {
    const { client } = await connect({ ...apiKeyHeaders(), 'x-gleap-session-id': OTHER_SESSION });
    await reportWorking(client, { sessionId: SESSION });
    await sendNote(client);
    await client.close();
    assert.deepEqual(lastWrite(), { session: OTHER_SESSION, explicit: undefined });
  });

  test('a session Gleap stopped is dropped, as the plugin drops its session file', async () => {
    const { client } = await connect(apiKeyHeaders());
    await reportWorking(client, { sessionId: SESSION });
    gleapApi.answerWith(() => ({ status: 409, data: { message: 'Stopped', stop: true } }));
    await sendNote(client);
    gleapApi.answerWith(() => ({ status: 200, data: {} }));
    await sendNote(client);
    await client.close();
    assert.deepEqual(lastWrite(), { session: undefined, explicit: undefined });
  });

  test('a refused session is not remembered', async () => {
    gleapApi.answerWith(() => ({ status: 404, data: { message: 'Session not found' } }));
    const { client } = await connect(apiKeyHeaders());
    await reportWorking(client, { sessionId: SESSION });
    gleapApi.answerWith(() => ({ status: 200, data: {} }));
    await sendNote(client);
    await client.close();
    assert.deepEqual(lastWrite(), { session: undefined, explicit: undefined });
  });
});
