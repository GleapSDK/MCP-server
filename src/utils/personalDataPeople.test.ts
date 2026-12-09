// The contacts a tool call learned about from the Gleap API's answers: only while a call is collecting, and never
// mixed between two calls that run at the same time.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { everyoneIn } from './personalDataFields.js';
import { collectingPeople, knowsTheContact, notePeopleIn } from './personalDataPeople.js';

const ticketOf = (name: string, userId?: string) => ({ id: `ticket-of-${name}`, bugId: 7, session: { _id: 's1', name, ...(userId ? { userId } : {}) } });

describe('the contacts a call learned about', () => {
  test('answers noted while a call collects are its contacts, once each, in order', async () => {
    const { value, people } = await collectingPeople(async () => {
      assert.equal(knowsTheContact(), false);
      notePeopleIn({ tickets: [ticketOf('Sara Miller', 'e2e-K4'), ticketOf('Wei')] });
      notePeopleIn(ticketOf('Sara Miller', 'e2e-K4'));
      assert.equal(knowsTheContact(), true);
      return 'done';
    });
    assert.equal(value, 'done');
    assert.deepEqual(everyoneIn(people), { names: ['Sara Miller', 'Wei'], userIds: ['e2e-K4'] });
    assert.deepEqual(people.byRecord.get('ticket-of-Wei'), { names: ['Wei'], userIds: [] });
  });

  test('an answer without a contact names nobody and tells nothing about the ticket', async () => {
    const { people } = await collectingPeople(async () => {
      notePeopleIn({ results: [{ id: 'm1', session: 's1', text: 'Hi' }] });
      notePeopleIn(null);
      notePeopleIn('text');
      assert.equal(knowsTheContact(), false);
    });
    assert.deepEqual(everyoneIn(people), { names: [], userIds: [] });
  });

  test('a ticket whose contact has no name, or that has no contact, has still been seen', async () => {
    await collectingPeople(async () => {
      notePeopleIn({ id: 't1', bugId: 9, session: { _id: 's1', name: '' } });
      assert.equal(knowsTheContact(), true);
    });
    await collectingPeople(async () => {
      notePeopleIn({ id: 't2', bugId: 10, session: null });
      assert.equal(knowsTheContact(), true);
    });
  });

  test('outside a collecting call nothing is kept', async () => {
    notePeopleIn(ticketOf('Sara Miller'));
    assert.equal(knowsTheContact(), false);
    const { people } = await collectingPeople(async () => undefined);
    assert.deepEqual(everyoneIn(people), { names: [], userIds: [] });
  });

  test('a call inside a collecting call joins it: both see the same contacts', async () => {
    const outer = await collectingPeople(async () => {
      const inner = await collectingPeople(async () => notePeopleIn(ticketOf('Sara')));
      notePeopleIn(ticketOf('Wei'));
      return everyoneIn(inner.people).names;
    });
    assert.deepEqual(outer.value, ['Sara', 'Wei']);
    assert.deepEqual(everyoneIn(outer.people).names, ['Sara', 'Wei']);
  });

  test('two calls at the same time keep their own contacts', async () => {
    const call = (name: string, delay: number) =>
      collectingPeople(async () => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        notePeopleIn(ticketOf(name));
        await new Promise((resolve) => setTimeout(resolve, delay));
      });
    const [first, second] = await Promise.all([call('Sara', 5), call('Wei', 1)]);
    assert.deepEqual(everyoneIn(first.people).names, ['Sara']);
    assert.deepEqual(everyoneIn(second.people).names, ['Wei']);
  });

  test('a call that throws still ends its collecting', async () => {
    await assert.rejects(collectingPeople(async () => { throw new Error('boom'); }), /boom/);
    assert.equal(knowsTheContact(), false);
  });
});
