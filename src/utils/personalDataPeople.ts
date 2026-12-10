import { AsyncLocalStorage } from "node:async_hooks";
import { nobody, peopleIn, type PeopleFound } from "./personalDataFields.js";
import { isPlainObject } from "./shareTokenRedaction.js";

/**
 * The contacts one tool call of a connection that hides personal data learned
 * about (personalDataMode.ts). A tool projects the Gleap API's answer before it
 * returns it, and the projection drops the contact: a ticket list keeps the
 * summary "Sara says …" but not the contact called Sara. So every answer of
 * the API is read for its contacts while the tool runs (`notePeopleIn`, called
 * by utils/api.ts), and their names are replaced in what the tool returns.
 *
 * Outside `collectingPeople` nothing is read or kept: a connection that does
 * not hide pays nothing.
 */
type Call = { found: PeopleFound; sawTicket: boolean };

const calls = new AsyncLocalStorage<Call>();

/**
 * Runs `run` and returns its value with the contacts the API named meanwhile.
 * Inside a call that is already collecting it joins that one, so every wrapper
 * around one tool call reads the same contacts.
 */
export const collectingPeople = async <T>(run: () => Promise<T>): Promise<{ value: T; people: PeopleFound }> => {
  const call = calls.getStore() ?? { found: nobody(), sawTicket: false };
  const value = await calls.run(call, run);
  return { value, people: call.found };
};

/**
 * Whether the call that is collecting has seen who its ticket is about: a
 * contact, named or not, or the ticket itself. Another read of the ticket
 * would then tell nothing new.
 */
export const knowsTheContact = (): boolean => {
  const call = calls.getStore();
  return !!call && (call.sawTicket || call.found.seen > 0);
};

/** Called with every answer of the Gleap API: remembers its contacts for the call that is collecting, if one is. */
export const notePeopleIn = (body: unknown): void => {
  const call = calls.getStore();
  if (!call) return;
  peopleIn(body, call.found);
  if (isPlainObject(body) && "bugId" in body) call.sawTicket = true;
};
