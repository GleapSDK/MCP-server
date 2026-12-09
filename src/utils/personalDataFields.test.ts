// What a connection that hides personal data gets instead of the fields that name a person, in the shapes the Gleap
// API answers with.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { HIDDEN, everyoneIn, hidePersonalFields, peopleEverywhere, peopleIn } from './personalDataFields.js';

const CONTACT_ID = '6acd609dbadbf99395c76a7f';
const TICKET_ID = '6acd60b0e0cc20ae1f21ea10';

const contact = () => ({
  _id: CONTACT_ID,
  id: CONTACT_ID,
  gleapId: 'a'.repeat(32),
  name: 'Dom Player',
  email: 'dom@studio.test',
  userId: 'player-8812',
  phone: '+43 660 1234567',
  lang: 'de',
  customData: { guild: 'Night Owls' },
});

describe('a contact leaves as its id', () => {
  test('a populated contact under session', () => {
    const out = hidePersonalFields({ id: TICKET_ID, title: 'Crash', session: contact() });
    assert.deepEqual(out, { id: TICKET_ID, title: 'Crash', session: { id: CONTACT_ID, lang: 'de' } });
  });

  test('a contact id stays an id', () => {
    assert.deepEqual(hidePersonalFields({ session: CONTACT_ID }), { session: CONTACT_ID });
  });

  test('a list of contacts', () => {
    assert.deepEqual(hidePersonalFields({ sessions: [contact(), CONTACT_ID] }), {
      sessions: [{ id: CONTACT_ID, lang: 'de' }, CONTACT_ID],
    });
  });

  test('a contact under a key nobody listed is known by its shape', () => {
    const out = hidePersonalFields({ samples: [{ id: CONTACT_ID, name: 'Dom Player', email: 'dom@studio.test', userId: 'player-8812' }] });
    assert.deepEqual(out, { samples: [{ id: CONTACT_ID }] });
  });

  test('a company leaves as its id', () => {
    assert.deepEqual(hidePersonalFields({ company: { _id: 'c1', name: 'Studio Games GmbH', domain: 'studio.test' } }), { company: { id: 'c1' } });
  });

  test('a name that is no id under a contact key is hidden', () => {
    assert.deepEqual(hidePersonalFields({ contact: 'Dom Player' }), { contact: HIDDEN });
  });
});

describe('fields that carry personal data are hidden', () => {
  test('on a ticket', () => {
    const out = hidePersonalFields({
      id: TICKET_ID,
      bugId: 143790,
      email: 'dom@studio.test',
      customData: { playerId: 'p-1' },
      emailHeaders: { from: 'Dom <dom@studio.test>' },
      originalEmailContent: '<p>Hi</p>',
      imageUrl: 'https://files.test/shot.png',
      userId: 'player-8812',
      location: { city: 'Vienna' },
      ip: '203.0.113.42',
    });
    assert.deepEqual(out, {
      id: TICKET_ID,
      bugId: 143790,
      email: HIDDEN,
      customData: HIDDEN,
      emailHeaders: HIDDEN,
      originalEmailContent: HIDDEN,
      imageUrl: HIDDEN,
      userId: HIDDEN,
      location: HIDDEN,
      ip: HIDDEN,
    });
  });

  test('a replay and the files of a ticket are hidden like its screenshot', () => {
    const out = hidePersonalFields({
      replayUrl: 'https://files.test/replay.json',
      replayDataUrl: 'https://files.test/replay-data.json',
      screenshotDataUrl: 'https://files.test/shot.json',
      replay: { events: [1, 2] },
      inlineFiles: [{ name: 'dom.png', url: 'https://files.test/2.png', type: 'image/png' }],
      hasWebReplay: true,
    });
    assert.deepEqual(out, {
      replayUrl: HIDDEN,
      replayDataUrl: HIDDEN,
      screenshotDataUrl: HIDDEN,
      replay: HIDDEN,
      inlineFiles: [{ type: 'image/png' }],
      hasWebReplay: true,
    });
  });

  test('a key that names a channel or a count is no personal field: numbers and statistics stay', () => {
    const value = {
      email: { sent: 120, opened: 80, answered: 12 },
      contacts: 532,
      sessions: 12,
      customers: { total: 3, new: 1 },
      phone: { calls: 4 },
      hasContact: true,
    };
    assert.deepEqual(hidePersonalFields(value), value);
  });

  test('a customer id that is an email address does not pass under another id key', () => {
    const out = hidePersonalFields({ contactUserId: 'dom@studio.test', customerId: 'dom@studio.test', orderId: 'A-4502-883', ticketId: '6acd60b0e0cc20ae1f21ea10' });
    assert.deepEqual(out, { contactUserId: HIDDEN, customerId: '[email]', orderId: 'A-4502-883', ticketId: '6acd60b0e0cc20ae1f21ea10' });
  });

  test('an empty field stays empty, so nothing reads as hidden data', () => {
    assert.deepEqual(hidePersonalFields({ email: null, customData: {}, imageUrl: '' }), { email: null, customData: {}, imageUrl: '' });
  });

  test('attachments keep their type only', () => {
    const out = hidePersonalFields({ attachments: [{ name: 'dom-passport.png', url: 'https://files.test/1.png', type: 'image/png' }] });
    assert.deepEqual(out, { attachments: [{ type: 'image/png' }] });
  });

  test('a sender that is a name is hidden, a sender id stays', () => {
    assert.deepEqual(hidePersonalFields({ sender: 'Dom Player' }), { sender: HIDDEN });
    assert.deepEqual(hidePersonalFields({ sender: CONTACT_ID }), { sender: CONTACT_ID });
  });

  test('form answers under a personal key are hidden, the others are scanned', () => {
    const out = hidePersonalFields({
      formData: { reportedBy: 'dom@studio.test', 'Your name': 'Dom Player', description: 'Crash, mail me at dom@studio.test', level: 3 },
    });
    assert.deepEqual(out, {
      formData: { reportedBy: HIDDEN, 'Your name': HIDDEN, description: 'Crash, mail me at [email]', level: 3 },
    });
  });
});

describe('everything else is scanned as text', () => {
  test('a message text loses the email and the phone number', () => {
    assert.deepEqual(hidePersonalFields({ text: 'I am dom@studio.test, call +43 660 1234567' }), { text: 'I am [email], call [phone]' });
  });

  test('ids, timestamps and links keep their value', () => {
    const value = {
      id: TICKET_ID,
      processingUser: '64f0c0ffee0000000000c0de',
      linkedTicketIds: ['012345678901234567890123'],
      createdAt: '2026-12-09T10:30:00.000Z',
      dashboardUrl: `https://app.gleap.io/projects/p1/bugs/${TICKET_ID}`,
    };
    assert.deepEqual(hidePersonalFields(value), value);
  });

  test('a link loses an email address but keeps its numbers', () => {
    assert.deepEqual(hidePersonalFields({ url: 'https://x.test/1234/5678/9012?m=dom@studio.test' }), { url: 'https://x.test/1234/5678/9012?m=[email]' });
  });

  test('a user agent and a browser keep their version', () => {
    const value = { userAgent: 'Mozilla/5.0 Chrome 120.0.0.0', browserVersion: '120.0.0.0', browserName: 'Edge 121.0.0.0' };
    assert.deepEqual(hidePersonalFields(value), value);
  });

  test('form answers are hidden by what the field asks for, not by a word inside its name', () => {
    const out = hidePersonalFields({
      formData: { contactReason: 'Billing', productName: 'Harvest Tales', numberOfUsers: '12', fileName: 'save.dat', Email: 'dom@studio.test', firstName: 'Dom', 'Full name': 'Dom Player', phoneNumber: '+43 660 1234567', user: 'Dom' },
    });
    assert.deepEqual(out, {
      formData: { contactReason: 'Billing', productName: 'Harvest Tales', numberOfUsers: '12', fileName: 'save.dat', Email: HIDDEN, firstName: HIDDEN, 'Full name': HIDDEN, phoneNumber: HIDDEN, user: HIDDEN },
    });
  });

  test('a version field keeps a four part version', () => {
    assert.deepEqual(hidePersonalFields({ appVersion: '1.12.0.3', sdkVersion: '14.2.0.1' }), { appVersion: '1.12.0.3', sdkVersion: '14.2.0.1' });
  });

  test('numbers, booleans and null pass through', () => {
    const value = { count: 3, open: true, closedAt: null, tags: ['vip', 'bug'] };
    assert.deepEqual(hidePersonalFields(value), value);
  });

  test('the input is not changed', () => {
    const input = { session: contact(), text: 'dom@studio.test' };
    const copy = structuredClone(input);
    hidePersonalFields(input);
    assert.deepEqual(input, copy);
  });
});

describe("the contact's name is replaced in the texts of the same answer", () => {
  const ticket = () => ({
    id: TICKET_ID,
    bugId: 53,
    title: 'Order missing',
    aiSummary: 'Dom Player says the order has not arrived.',
    session: contact(),
    kaiSupportFinding: { description: 'Customer Dom reports that since the update the order page is empty.' },
    metaData: { currentUrl: 'https://shop.test/?case=K4&name=Dom&lang=de' },
    processingUser: { id: '64f0c0ffee0000000000c0de', firstName: 'Anna', lastName: 'Agent', email: 'anna@gleap.test' },
    company: { _id: 'c1', name: 'Player Studios' },
  });

  test('peopleIn finds the contacts of an answer, not teammates or companies', () => {
    assert.deepEqual(everyoneIn(peopleIn(ticket())), { names: ['Dom Player'], userIds: ['player-8812'] });
    assert.deepEqual(everyoneIn(peopleIn({ sessions: [contact(), { name: 'Wei' }], results: [{ contact: { name: 'Sara', userId: 'e2e-K4' } }] })), {
      names: ['Dom Player', 'Wei', 'Sara'],
      userIds: ['player-8812', 'e2e-K4'],
    });
    assert.deepEqual(everyoneIn(peopleIn({ title: 'x', count: 3 })), { names: [], userIds: [] });
  });

  test('peopleIn counts a contact without a name: who it is has been seen', () => {
    assert.equal(peopleIn({ id: TICKET_ID, session: { _id: CONTACT_ID, name: '', email: null } }).seen, 1);
    assert.equal(peopleIn({ id: TICKET_ID, session: CONTACT_ID }).seen, 0);
  });

  test('a ticket: summary, finding and page link lose the name, the teammate keeps theirs', () => {
    const out = hidePersonalFields(ticket());
    assert.deepEqual(out, {
      id: TICKET_ID,
      bugId: 53,
      title: 'Order missing',
      aiSummary: '[name] says the order has not arrived.',
      session: { id: CONTACT_ID, lang: 'de' },
      kaiSupportFinding: { description: 'Customer [name] reports that since the update the order page is empty.' },
      metaData: { currentUrl: 'https://shop.test/?case=K4&name=[name]&lang=de' },
      processingUser: { id: '64f0c0ffee0000000000c0de', firstName: 'Anna', lastName: 'Agent', email: HIDDEN },
      company: { id: 'c1' },
    });
  });

  test("a list: a contact's name is replaced in its own ticket only", () => {
    const OTHER = '6acd60b0e0cc20ae1f21ea11';
    const list = {
      results: [
        { id: TICKET_ID, aiSummary: 'Harper asks how to export. Sara is in copy.', session: { _id: 's1', name: 'Harper Lane' } },
        { id: OTHER, aiSummary: 'Sara cannot log in; Harper from support helped.', session: { _id: 's2', name: 'Sara Miller' } },
      ],
    };
    assert.deepEqual(hidePersonalFields(list), {
      results: [
        { id: TICKET_ID, aiSummary: '[name] asks how to export. Sara is in copy.', session: { id: 's1' } },
        { id: OTHER, aiSummary: '[name] cannot log in; Harper from support helped.', session: { id: 's2' } },
      ],
    });
  });

  test("contacts the caller knows: by record for a projected list, everywhere for one conversation", () => {
    const OTHER = '6acd60b0e0cc20ae1f21ea11';
    const raw = { tickets: [{ _id: TICKET_ID, session: { name: 'Harper Lane' } }, { _id: OTHER, session: { name: 'Sara Miller' } }] };
    const slim = { results: [{ id: TICKET_ID, aiSummary: 'Harper and Sara' }, { id: OTHER, aiSummary: 'Harper and Sara' }] };
    assert.deepEqual(hidePersonalFields(slim, peopleIn(raw)), {
      results: [{ id: TICKET_ID, aiSummary: '[name] and Sara' }, { id: OTHER, aiSummary: 'Harper and [name]' }],
    });

    const messages = { results: [{ id: 'm1', sender: CONTACT_ID, text: "Sorry about that, Wei. I've passed this to a teammate." }] };
    assert.deepEqual(hidePersonalFields(messages), messages);
    assert.deepEqual(hidePersonalFields(messages, peopleEverywhere({ names: ['Wei'], userIds: [] })), {
      results: [{ id: 'm1', sender: CONTACT_ID, text: "Sorry about that, [name]. I've passed this to a teammate." }],
    });
  });

  test('a contact with a handle: links and texts with a word of the handle stay whole', () => {
    const value = {
      picture: 'https://staticfiles.gleap.io/a/gleap.png',
      text: 'Answer from the Gleap dashboard for gleap_devs',
    };
    assert.deepEqual(hidePersonalFields(value, peopleEverywhere({ names: ['gleap_devs'], userIds: [] })), {
      picture: 'https://staticfiles.gleap.io/a/gleap.png',
      text: 'Answer from the Gleap dashboard for [name]',
    });
  });

  test('ids and values Gleap sets itself keep their value even when they hold the name', () => {
    const value = { id: 'harper', ticketId: TICKET_ID, tags: ['Harper', 'vip'], status: 'HARPER', statusLabel: 'Harper', type: 'harper', text: 'Harper wrote' };
    assert.deepEqual(hidePersonalFields(value, peopleEverywhere({ names: ['Harper'], userIds: [] })), { ...value, text: '[name] wrote' });
  });
});
