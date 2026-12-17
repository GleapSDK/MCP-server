// A coding session the caller may not work in: the Server refuses with 404 and a code on the body
// (`error.details.type`: app_session_not_shared when Operator is not shared with the person,
// app_session_not_starter when another teammate started the session). That refusal reaches the agent as an
// error with the Server's own sentence. Gleap's public workflow copy is served only for a 404 without such a code
// (an unknown session or ticket, or an older Server), as before.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import axios from 'axios';
import { z } from 'zod';

process.env.GLEAP_API_BASE = 'https://gleap-api.invalid/v3';
const { registerSessionTools, fetchWorkflow } = await import('../src/tools/session.tool.js');
const { runWithCreds } = await import('../src/utils/credentials.js');
const { applySessionScopePolicy } = await import('../src/utils/sessionScope.js');
const { sessionRoute } = await import('../src/utils/kaiSession.js');

const tools = new Map();
const registry = {
  registerTool(name, config, handler) { tools.set(name, { config, handler }); },
  registerPrompt() {},
};
applySessionScopePolicy(registry);
registerSessionTools(registry);

const PROJECT = '613b5dd730aed737108f87ab';
const NOT_SHARED_SESSION = '64f0c0ffee0000000000aaaa';
const NOT_STARTER_SESSION = '64f0c0ffee0000000000bbbb';
const NOT_SHARED_SENTENCE = 'Operator is not shared with you, so your app cannot work in its coding sessions. Ask an admin to share Operator with you.';
const NOT_STARTER_SENTENCE = 'This coding session belongs to the teammate who started it. Start your own from the ticket in Gleap.';
const PUBLIC_COPY = '# Gleap fix workflow (public copy)';

const refusals = {
  [NOT_SHARED_SESSION]: { type: 'app_session_not_shared', message: NOT_SHARED_SENTENCE },
  [NOT_STARTER_SESSION]: { type: 'app_session_not_starter', message: NOT_STARTER_SENTENCE },
  // By ticket: another teammate's app is live on #7.
  '#7': { type: 'app_session_not_starter', message: NOT_STARTER_SENTENCE },
};

let requests;
beforeEach(() => {
  requests = [];
  axios.defaults.adapter = async (config) => {
    requests.push({ method: config.method, url: config.url, params: config.params });
    if (config.url.startsWith('https://www.gleap.ai/agent-setup/')) {
      return { data: PUBLIC_COPY, status: 200, statusText: 'OK', headers: {}, config };
    }
    const session = /\/gleapcode\/sessions\/([a-f0-9]{24})\//.exec(new URL(config.url).pathname)?.[1];
    const refusal = refusals[session ?? config.params?.ticketId];
    const error = refusal
      ? { statusCode: 404, title: 'Not Found', message: refusal.message, details: { type: refusal.type } }
      : { statusCode: 404, title: 'Not Found', message: 'Unknown session', details: {} };
    throw new axios.AxiosError('Not found', 'ERR_BAD_REQUEST', config, null, { data: { error }, status: 404, statusText: 'Not Found', headers: {}, config });
  };
});

const inProject = (fn) => runWithCreds({ apiKey: 'test-only', projectId: PROJECT }, fn);
const brief = (sessionId) => inProject(() => {
  const { config, handler } = tools.get('get_session_brief');
  return handler(z.object(config.inputSchema).strict().parse({ sessionId }));
});
const workflow = (target) => inProject(() => fetchWorkflow(sessionRoute(target, 'agent-workflow'), 'fix', target));
const fetchedPublicCopy = () => requests.some((request) => request.url.startsWith('https://www.gleap.ai/'));

describe('a refused coding session', () => {
  for (const [sessionId, sentence, name] of [
    [NOT_SHARED_SESSION, NOT_SHARED_SENTENCE, 'Operator not shared'],
    [NOT_STARTER_SESSION, NOT_STARTER_SENTENCE, 'not the starter'],
  ]) {
    test(`get_agent_workflow (${name}): an error with the Server's sentence, never the public copy`, async () => {
      const res = await workflow({ sessionId });
      assert.equal(res.isError, true);
      const text = res.content.map((c) => c.text).join('\n');
      assert.ok(text.includes(sentence), text);
      assert.ok(!text.includes(PUBLIC_COPY), 'the public copy hid the refusal');
      assert.ok(!/Check the id/.test(text), text);
      assert.equal(fetchedPublicCopy(), false);
    });

    test(`get_session_brief (${name}): an error with the Server's sentence`, async () => {
      const res = await brief(sessionId);
      assert.equal(res.isError, true);
      assert.ok(res.content.map((c) => c.text).join('\n').includes(sentence));
      assert.equal(fetchedPublicCopy(), false);
    });
  }

  test("by ticket: another teammate's live session is an error with the Server's sentence", async () => {
    const res = await workflow({ ticketId: '#7' });
    assert.equal(res.isError, true);
    assert.ok(res.content.map((c) => c.text).join('\n').includes(NOT_STARTER_SENTENCE));
    assert.equal(fetchedPublicCopy(), false);
  });

  test('an unknown session still gets the public copy, as before', async () => {
    const res = await workflow({ sessionId: '64f0c0ffee0000000000cccc' });
    assert.notEqual(res.isError, true);
    assert.equal(res.content[0].text, PUBLIC_COPY);
    assert.equal(fetchedPublicCopy(), true);
  });
});
