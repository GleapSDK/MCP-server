// A tool result as a connection that hides personal data gets it: both parts of the result (the text a model reads and
// structuredContent), JSON and prose, files, and the one thing an open tool's result loses.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { peopleEverywhere } from './personalDataFields.js';
import { hidePersonalDataInResult, hideSessionMessagesInResult } from './personalDataMode.js';

const CONTACT_ID = '6acd609dbadbf99395c76a7f';
const ticket = () => ({ id: '6acd60b0e0cc20ae1f21ea10', title: 'Crash', session: { id: CONTACT_ID, name: 'Dom Player', email: 'dom@studio.test', gleapId: 'a'.repeat(32) } });
const masked = { id: '6acd60b0e0cc20ae1f21ea10', title: 'Crash', session: { id: CONTACT_ID } };

describe('the result of a tool on customer data', () => {
  test('JSON text and structuredContent lose the same fields, and the text keeps its layout', () => {
    const pretty = hidePersonalDataInResult({ content: [{ type: 'text', text: JSON.stringify(ticket(), null, 2) }], structuredContent: ticket() });
    assert.deepEqual(pretty, { content: [{ type: 'text', text: JSON.stringify(masked, null, 2) }], structuredContent: masked });
    const compact = hidePersonalDataInResult({ content: [{ type: 'text', text: JSON.stringify(ticket()) }] });
    assert.deepEqual(compact, { content: [{ type: 'text', text: JSON.stringify(masked) }] });
  });

  test('prose is scanned', () => {
    const out = hidePersonalDataInResult({ content: [{ type: 'text', text: 'Sent to dom@studio.test (ticket #143790).' }] });
    assert.deepEqual(out, { content: [{ type: 'text', text: 'Sent to [email] (ticket #143790).' }] });
  });

  test('an image or a file is replaced by a note', () => {
    const out = hidePersonalDataInResult({ content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'text', text: 'Screenshot' }] });
    assert.ok(typeof out === 'object' && out !== null && 'content' in out && Array.isArray(out.content));
    assert.equal(out.content.length, 2);
    assert.equal(JSON.stringify(out).includes('AAAA'), false);
    assert.match(JSON.stringify(out.content[0]), /hidden/);
    assert.deepEqual(out.content[1], { type: 'text', text: 'Screenshot' });
  });

  test('an error result is masked too and stays an error', () => {
    const out = hidePersonalDataInResult({ isError: true, content: [{ type: 'text', text: 'No contact dom@studio.test' }], structuredContent: { error: true, message: 'No contact dom@studio.test' } });
    assert.deepEqual(out, { isError: true, content: [{ type: 'text', text: 'No contact [email]' }], structuredContent: { error: true, message: 'No contact [email]' } });
  });
});

describe("the result of a tool on the team's own content", () => {
  const article = () => ({ title: 'Contact us', content: 'Write to support@studio.test or call +43 1 2345678' });

  test('stays as it is', () => {
    const result = { content: [{ type: 'text', text: JSON.stringify(article(), null, 2) }], structuredContent: article() };
    assert.deepEqual(hideSessionMessagesInResult(result), result);
  });

  test("loses personal data only in a coding session's new customer messages", () => {
    const body = { ...article(), newCustomerMessages: [{ text: 'It is dom@studio.test' }], data: { newCustomerMessages: ['dom@studio.test again'] } };
    const expected = { ...article(), newCustomerMessages: [{ text: 'It is [email]' }], data: { newCustomerMessages: ['[email] again'] } };
    const out = hideSessionMessagesInResult({ content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body });
    assert.deepEqual(out, { content: [{ type: 'text', text: JSON.stringify(expected) }], structuredContent: expected });
  });
});

describe('names the API named during the call', () => {
  test('are replaced in a result that itself carries no contact', () => {
    const body = { results: [{ id: 'm1', text: 'Sorry about that, Wei.' }] };
    const result = { content: [{ type: 'text', text: JSON.stringify(body) }, { type: 'text', text: 'Sent to Wei.' }], structuredContent: body };
    const expected = { results: [{ id: 'm1', text: 'Sorry about that, [name].' }] };
    assert.deepEqual(hidePersonalDataInResult(result, peopleEverywhere({ names: ['Wei'], userIds: [] })), {
      content: [{ type: 'text', text: JSON.stringify(expected) }, { type: 'text', text: 'Sent to [name].' }],
      structuredContent: expected,
    });
  });

  test('and so are the ones the result names itself, in its prose as well', () => {
    const body = { title: 'Crash', session: { id: CONTACT_ID, name: 'Dom Player', email: 'dom@studio.test', gleapId: 'a'.repeat(32) } };
    const result = { content: [{ type: 'text', text: JSON.stringify(body) }, { type: 'text', text: 'Ticket of Dom.' }], structuredContent: body };
    assert.deepEqual(hidePersonalDataInResult(result), {
      content: [{ type: 'text', text: JSON.stringify({ title: 'Crash', session: { id: CONTACT_ID } }) }, { type: 'text', text: 'Ticket of [name].' }],
      structuredContent: { title: 'Crash', session: { id: CONTACT_ID } },
    });
  });
});
