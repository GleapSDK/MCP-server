import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import axios from 'axios';
import { z } from 'zod';

process.env.GLEAP_API_BASE = 'https://gleap-api.invalid/v3';
const { registerSettingsTools } = await import('../src/tools/settings.tool.js');
const { GetSettingsArgs } = await import('../src/schemas/settings.schema.js');
const { runWithCreds } = await import('../src/utils/credentials.js');
const { applySessionScopePolicy } = await import('../src/utils/sessionScope.js');

const tools = new Map();
const registry = { registerTool(name, config, handler) { tools.set(name, { config, handler }); } };
applySessionScopePolicy(registry);
registerSettingsTools(registry);

const MACRO_A = 'a'.repeat(24);
const MACRO_B = 'b'.repeat(24);

let requests;
beforeEach(() => {
  requests = [];
  axios.defaults.adapter = async config => {
    requests.push({ method: config.method, url: config.url, params: config.params ?? {} });
    return { data: { settings: [] }, status: 200, statusText: 'OK', headers: {}, config };
  };
});
const call = (name, args) => runWithCreds({ apiKey: 'test-only', projectId: 'test-project' }, async () => {
  const { config, handler } = tools.get(name);
  return handler(z.object(config.inputSchema).parse(args));
});

test('get_settings reads static translations in one language, by text keys and by words', async () => {
  const result = await call('get_settings', { page: 'static-translations', locale: 'de', texts: ['newConversation', 'sendMessage'], search: 'new conversation' });
  assert.equal(result.isError, undefined);
  assert.deepEqual(requests.map(r => [r.method, r.url]), [['get', 'https://gleap-api.invalid/v3/settings']]);
  assert.deepEqual(requests[0].params, { page: 'static-translations', locale: 'de', texts: 'newConversation,sendMessage', search: 'new conversation' });
});

test('locale, texts or search alone read the Static translations page', async () => {
  await call('get_settings', { search: 'we are back' });
  await call('get_settings', { locale: 'fr' });
  assert.deepEqual(requests.map(r => r.params), [{ page: 'static-translations', search: 'we are back' }, { page: 'static-translations', locale: 'fr' }]);
});

test('a page or keys alone are sent as before, without the texts parameters', async () => {
  await call('get_settings', { page: 'operating-hours' });
  await call('get_settings', { keys: ['flowConfig.color', 'flowConfig.timezone'] });
  assert.deepEqual(requests.map(r => r.params), [{ page: 'operating-hours' }, { keys: 'flowConfig.color,flowConfig.timezone' }]);
});

test('nothing to read: refused without a request', async () => {
  const result = await call('get_settings', {});
  assert.equal(result.isError, true);
  assert.equal(requests.length, 0);
});

test('the texts parameters are bounded', () => {
  assert.equal(GetSettingsArgs.safeParse({ texts: Array.from({ length: 51 }, (_, index) => `key${index}`) }).success, false);
  assert.equal(GetSettingsArgs.safeParse({ search: 'x'.repeat(101) }).success, false);
  assert.equal(GetSettingsArgs.safeParse({ locale: 'x'.repeat(36) }).success, false);
  assert.equal(GetSettingsArgs.safeParse({ texts: ['k'.repeat(81)] }).success, false);
  assert.equal(GetSettingsArgs.safeParse({ page: 'static-translations', locale: 'zh-Hant', texts: ['newConversation'], search: 'new' }).success, true);
});

test('a page of items is read in pages: skip and limit go to the API', async () => {
  const result = await call('get_settings', { page: 'macros', skip: 200, limit: 100 });
  assert.equal(result.isError, undefined);
  await call('get_settings', { page: 'macros', skip: 0 });
  assert.deepEqual(requests.map(r => r.params), [{ page: 'macros', skip: 200, limit: 100 }, { page: 'macros', skip: 0 }]);
});

test('macros are read with their full content by ids, sent comma-separated', async () => {
  const result = await call('get_settings', { page: 'macros', ids: [MACRO_A, MACRO_B] });
  assert.equal(result.isError, undefined);
  assert.deepEqual(requests.map(r => [r.method, r.url]), [['get', 'https://gleap-api.invalid/v3/settings']]);
  assert.deepEqual(requests[0].params, { page: 'macros', ids: `${MACRO_A},${MACRO_B}` });
});

test('skip, limit and ids are bounded', () => {
  const accepts = args => GetSettingsArgs.safeParse({ page: 'macros', ...args }).success;
  const ids = count => Array.from({ length: count }, (_, index) => index.toString(16).padStart(24, '0'));
  for (const skip of [-1, 1.5, '1']) assert.equal(accepts({ skip }), false, `skip ${skip}`);
  for (const limit of [0, 501, 1.5]) assert.equal(accepts({ limit }), false, `limit ${limit}`);
  assert.equal(accepts({ ids: ids(26) }), false);
  assert.equal(accepts({ ids: [`${MACRO_A},${MACRO_B}`] }), false);
  assert.equal(accepts({ skip: 0, limit: 1, ids: ids(25) }), true);
  assert.equal(accepts({ limit: 500 }), true);
});

test('the descriptions show how to read and change one text in one language', () => {
  const pages = tools.get('list_setting_pages').config.description;
  const read = tools.get('get_settings').config.description;
  const write = tools.get('update_settings').config.description;
  for (const description of [pages, write]) {
    assert.match(description, /\{key:'flowConfig\.staticTranslations', value:\[\{key:'newConversation', locale:'de', text:'[^']+'\}\]\}/);
    assert.match(description, /text null/);
  }
  assert.match(read, /locale/);
  assert.match(read, /texts/);
  assert.match(read, /search/);
  assert.doesNotMatch(pages, /static-translations \(flowConfig\.staticTranslations\);/);
});
