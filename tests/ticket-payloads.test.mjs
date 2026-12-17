// Ticket results go into a model's context. Lists give each custom field as plain text
// (descriptions are stored as editor documents, one node per word), and a ticket's
// assignee is who it is (id, name, email), not the teammate's whole account.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import axios from 'axios';
import { z } from 'zod';

process.env.GLEAP_API_BASE = 'https://gleap-api.invalid/v3';
const { registerTicketTools } = await import('../src/tools/ticket.tool.js');
const { runWithCreds } = await import('../src/utils/credentials.js');

const tools = new Map();
registerTicketTools({ registerTool(name, config, handler) { tools.set(name, { config, handler }); } });

const call = (name, args) => {
  const { config, handler } = tools.get(name);
  return runWithCreds({ apiKey: 'test-only', projectId: 'payload-project' }, async () =>
    handler(z.object(config.inputSchema).parse(args)),
  );
};

const words = (sentence) =>
  sentence.split(' ').flatMap((word, i) => (i === 0 ? [] : [{ type: 'text', text: ' ' }]).concat({ type: 'text', text: word }));
const doc = (...paragraphs) => ({ type: 'doc', content: paragraphs.map((p) => ({ type: 'paragraph', content: words(p) })) });

const assignee = {
  id: 'u1',
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
  profileImageUrl: 'https://example.com/ada.png',
  notificationSettings: { quietHours: { enabled: false } },
  signupTrialStartedAt: '2026-01-01T00:00:00.000Z',
};

let apiAnswers;
beforeEach(() => {
  apiAnswers = {};
  axios.defaults.adapter = async (config) => {
    const data = config.url.endsWith('/projects/ticket-types')
      ? { projectId: 'payload-project', ticketTypes: [] }
      : (Object.entries(apiAnswers).find(([path]) => config.url.endsWith(path))?.[1] ?? {});
    return { data, status: 200, statusText: 'OK', headers: {}, config };
  };
});

describe('find_tickets', () => {
  test('gives an editor-document field as its plain text and keeps other fields as they are', async () => {
    apiAnswers['/tickets'] = { tickets: [{ id: 't1', formData: { description: doc('As we build more flows', 'we need conditions'), rating: 5, page: 'https://example.com' } }], count: 1, totalCount: 1 };
    const { structuredContent } = await call('find_tickets', {});
    assert.deepEqual(structuredContent.tickets[0].formData, {
      description: 'As we build more flows\nwe need conditions',
      rating: 5,
      page: 'https://example.com',
    });
  });

  test('cuts a long field to 1000 characters', async () => {
    apiAnswers['/tickets'] = { tickets: [{ id: 't1', formData: { description: doc('x'.repeat(5000)) } }], count: 1, totalCount: 1 };
    const { structuredContent } = await call('find_tickets', {});
    assert.equal(structuredContent.tickets[0].formData.description.length, 1000);
  });
  test('marks a cut field with an ellipsis and cuts between words', async () => {
    apiAnswers['/tickets'] = { tickets: [{ id: 't1', formData: { description: doc('word '.repeat(400).trim()) } }], count: 1, totalCount: 1 };
    const { structuredContent } = await call('find_tickets', {});
    const text = structuredContent.tickets[0].formData.description;
    assert.ok(text.length <= 1000, `length ${text.length}`);
    assert.match(text, /(^| )word …$/);
  });
});

describe('get_ticket', () => {
  test('gives the assignee as id, name and email only', async () => {
    apiAnswers['/tickets/t1'] = { id: 't1', processingUser: assignee };
    const { structuredContent } = await call('get_ticket', { ticketId: 't1' });
    assert.deepEqual(structuredContent.processingUser, { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' });
  });

  test('leaves an assignee given as an id as it is', async () => {
    apiAnswers['/tickets/t1'] = { id: 't1', processingUser: 'u1' };
    const { structuredContent } = await call('get_ticket', { ticketId: 't1' });
    assert.equal(structuredContent.processingUser, 'u1');
  });
});
