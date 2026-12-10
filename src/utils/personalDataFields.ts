import { knownPeople, maskKnownPeople, maskPersonalText, type Contacts, type KnownPeople, type MaskOptions } from "./personalDataText.js";
import { isPlainObject } from "./shareTokenRedaction.js";

/**
 * The fields of a Gleap API answer that name a person, as a connection that
 * hides personal data gets them (personalDataMode.ts).
 *
 *  - A contact or a company leaves as its id (a contact also keeps `lang`, which
 *    a reply needs). The id is the stable placeholder: a model can still tell
 *    that three tickets come from the same person, and every tool that acts on
 *    a ticket takes the ticket's id.
 *  - A field that holds personal data whatever its text (an email address, the
 *    customer's own user id, custom attributes, the original email, a
 *    screenshot link) becomes HIDDEN, so it reads as "there, not shown" and
 *    never as "empty".
 *  - Every other string is scanned for patterns (personalDataText.ts), and
 *    for the names and user ids of the contacts the answer is about: Gleap's
 *    own texts name the customer (a reply's "…, Sara.", a finding, a summary).
 *
 * Keys are matched by name, not by tool, so an answer nobody projected is
 * covered as well. A name of somebody the answer is not about has no key and
 * no pattern: it stays. Leaf module: no I/O, and the input is never changed.
 */

export const HIDDEN = "[hidden]";

const OBJECT_ID = /^[a-f0-9]{24}$/i;

// Compared in lower case.
const PERSON_KEYS = new Set([
  "session",
  "sessions",
  "contact",
  "contacts",
  "respondent",
  "respondents",
  "customer",
  "customers",
  "company",
  "companies",
]);

// Hidden whatever they hold.
const HIDDEN_KEYS = new Set([
  "customdata",
  "emailheaders",
  "originalemailcontent",
  "fallbackuser",
  "location",
  "geolocation",
  "phonecall",
  "replay",
  "imageurl",
  "screenshoturl",
  "screenshotdataurl",
  "screenrecordingurl",
  "replayurl",
  "replaydataurl",
  "avatar",
  "avatarurl",
  "profileimageurl",
]);

// Hidden when they hold text. The same names also label a channel or a count (`email: { sent, opened }`), which stays.
const HIDDEN_TEXT_KEYS = new Set([
  "email",
  "emails",
  "customeremail",
  "customername",
  "companyname",
  "phone",
  "phonenumber",
  "userid",
  "username",
  "ip",
  "ipaddress",
  "address",
]);

// What a contact or company document carries; statistics under the same key (`customers: { total }`) carry none.
const DOCUMENT_KEYS = ["id", "_id", "gleapId", "email", "name", "userId"];

// A form is the customer's own: its field names are whatever the team called them.
const FORM_DETAIL_WORDS = new Set(["email", "mail", "phone", "telephone", "tel", "mobile", "address", "adresse", "birthday", "birthdate", "iban"]);
const FORM_PERSON_KEYS = new Set(["name", "username", "fullname", "firstname", "lastname", "surname", "nickname", "user", "contact", "customer", "reportedby"]);
const NAME_QUALIFIERS = new Set(["your", "my", "the", "full", "first", "last", "sur", "given", "family", "nick", "display", "user", "contact", "customer", "player"]);

// An id is kept when it is Gleap's own (an ObjectId); any other id is scanned for an address.
const ID_KEY = /^_?id$|Ids?$/;
const TIME_KEY = /At$|^cursor$/;
const URL_KEY = /url$/i;
// Fields whose numbers are versions, never addresses.
const VERSION_KEY = /version|build|release|agent|browser/i;

const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0) ||
  (isPlainObject(value) && Object.keys(value).length === 0);

const scanOptionsFor = (key: string): MaskOptions => {
  if (ID_KEY.test(key) || URL_KEY.test(key)) return { emailsOnly: true };
  if (VERSION_KEY.test(key)) return { keepIps: true };
  return {};
};

const scanString = (key: string, text: string): string => {
  if (TIME_KEY.test(key) || OBJECT_ID.test(text)) return text;
  return maskPersonalText(text, scanOptionsFor(key));
};

const isText = (value: unknown): boolean =>
  typeof value === "string" || (Array.isArray(value) && value.some((item) => typeof item === "string"));

/** A contact as the API serializes one, also under a key this module does not list. A ticket (`bugId`) is never one. */
const looksLikePerson = (value: Record<string, unknown>): boolean =>
  typeof value.gleapId === "string" || ("email" in value && "userId" in value && !("bugId" in value));

const personRef = (person: Record<string, unknown>): Record<string, unknown> => {
  const id = person.id ?? person._id;
  return {
    ...(typeof id === "string" || typeof id === "number" ? { id } : {}),
    ...(typeof person.lang === "string" ? { lang: person.lang } : {}),
  };
};

const personOrId = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(personOrId);
  if (isPlainObject(value)) return DOCUMENT_KEYS.some((key) => key in value) ? personRef(value) : hideFields(value);
  // A count or a flag under the same key is no person.
  if (typeof value !== "string") return value;
  return OBJECT_ID.test(value) ? value : HIDDEN;
};

/** A file's name and link can name the person, and the file shows whatever they sent: its type stays. */
const attachmentTypes = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map((item) => (isPlainObject(item) && typeof item.type === "string" ? { type: item.type } : {}))
    : HIDDEN;

/** A message's sender is an id, or the name an email came from. */
const senderId = (value: unknown): unknown => {
  if (typeof value !== "string") return hideFields(value);
  return OBJECT_ID.test(value) ? value : HIDDEN;
};

/** Whether a form field asks for the person: `Your name`, `email`, `phoneNumber`; not `productName` or `contactReason`. */
const asksForThePerson = (key: string): boolean => {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (FORM_PERSON_KEYS.has(words.join(""))) return true;
  if (words.at(-1) === "name") return words.slice(0, -1).every((word) => NAME_QUALIFIERS.has(word));
  return words.some((word) => FORM_DETAIL_WORDS.has(word));
};

const formAnswers = (form: unknown): unknown => {
  if (!isPlainObject(form)) return hideFields(form);
  return Object.fromEntries(
    Object.entries(form).map(([key, answer]) => [
      key,
      isEmpty(answer) ? answer : asksForThePerson(key) ? HIDDEN : hideFields(answer),
    ]),
  );
};

// Fields with a rule of their own, by lower-case key.
const FIELD_RULES = new Map<string, (value: unknown) => unknown>([
  ["attachments", attachmentTypes],
  ["inlinefiles", attachmentTypes],
  ["sender", senderId],
  ["formdata", formAnswers],
]);

const hideField = (key: string, value: unknown): unknown => {
  if (isEmpty(value)) return value;
  const name = key.toLowerCase();
  if (PERSON_KEYS.has(name)) return personOrId(value);
  if (HIDDEN_KEYS.has(name)) return HIDDEN;
  // `contactUserId` and the like: the customer's own id, often their email address.
  if ((HIDDEN_TEXT_KEYS.has(name) || name.endsWith("userid")) && isText(value)) return HIDDEN;
  const rule = FIELD_RULES.get(name);
  if (rule) return rule(value);
  if (typeof value === "string") return scanString(key, value);
  if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? scanString(key, item) : hideFields(item)));
  return hideFields(value);
};

/** `value` without the fields that name a person, every other string scanned for patterns. */
const hideFields = (value: unknown): unknown => {
  if (typeof value === "string") return maskPersonalText(value);
  if (Array.isArray(value)) return value.map(hideFields);
  if (!isPlainObject(value)) return value;
  if (looksLikePerson(value)) return personRef(value);
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, hideField(key, child)]));
};

// Keys whose object is a contact. A company is no person: its name stays out of the names to replace.
const CONTACT_KEYS = new Set([...PERSON_KEYS].filter((key) => !key.startsWith("compan")));
const MAX_PEOPLE = 2_000;
// Values Gleap sets itself, which a model filters and writes back by: a tag "Billing" or a status stays as it is.
const OWN_VALUE_KEY = /^(?:tags?|type|status|priority|lang|channel|senderType|dashboardUrl|shareUrl)$|Label$|Type$/;

type ContactList = { names: string[]; userIds: string[] };

/**
 * The contacts an answer carries. A contact that hangs on a record with an id
 * (a ticket's `session`) belongs to that record: in a list of fifty tickets a
 * contact called Mark must not turn "Mark as done" into "[name] as done" in
 * the other forty-nine. `seen` counts contacts with or without a name.
 */
export type PeopleFound = { everywhere: ContactList; byRecord: Map<string, ContactList>; seen: number };

export const nobody = (): PeopleFound => ({ everywhere: { names: [], userIds: [] }, byRecord: new Map(), seen: 0 });

/** Contacts that belong to no record: their names are replaced in every text. */
export const peopleEverywhere = (contacts: Contacts): PeopleFound => ({
  everywhere: { names: [...contacts.names], userIds: [...contacts.userIds] },
  byRecord: new Map(),
  seen: contacts.names.length + contacts.userIds.length,
});

const addOnce = (list: string[], value: unknown): void => {
  if (typeof value === "string" && value.trim() && !list.includes(value)) list.push(value);
};

const listOf = (found: PeopleFound, recordId: string | null): ContactList => {
  if (!recordId) return found.everywhere;
  const known = found.byRecord.get(recordId);
  if (known) return known;
  const list: ContactList = { names: [], userIds: [] };
  found.byRecord.set(recordId, list);
  return list;
};

const idOf = (node: Record<string, unknown>): string | null => {
  const id = node.id ?? node._id;
  return typeof id === "string" && id ? id : null;
};

/** The contacts `value` (any JSON) carries, added to `into`. Past MAX_PEOPLE contacts it stops reading. */
export const peopleIn = (value: unknown, into: PeopleFound = nobody()): PeopleFound => {
  const visit = (node: unknown, at: { key: string; record: string | null }): void => {
    if (Array.isArray(node)) return node.forEach((item) => visit(item, at));
    if (!isPlainObject(node) || into.seen >= MAX_PEOPLE) return;
    const isContact = CONTACT_KEYS.has(at.key.toLowerCase()) || looksLikePerson(node);
    if (isContact) {
      into.seen += 1;
      const list = listOf(into, at.record);
      addOnce(list.names, node.name);
      addOnce(list.userIds, node.userId);
    }
    const record = isContact ? at.record : (idOf(node) ?? at.record);
    for (const [key, child] of Object.entries(node)) visit(child, { key, record });
  };
  visit(value, { key: "", record: null });
  return into;
};

/** Every contact of `found`, whatever record it belongs to. */
export const everyoneIn = (found: PeopleFound): ContactList => {
  const all: ContactList = { names: [...found.everywhere.names], userIds: [...found.everywhere.userIds] };
  for (const list of found.byRecord.values()) {
    for (const name of list.names) addOnce(all.names, name);
    for (const userId of list.userIds) addOnce(all.userIds, userId);
  }
  return all;
};

/** Every string of `value` without the names of its contacts: a record's own, and the ones that belong to no record. */
const withoutPeople = (value: unknown, found: PeopleFound): unknown => {
  const everywhere = knownPeople(found.everywhere);
  const inRecord = (recordId: string | null, outer: KnownPeople): KnownPeople => {
    const own = recordId ? found.byRecord.get(recordId) : undefined;
    if (!own) return outer;
    return knownPeople({ names: [...found.everywhere.names, ...own.names], userIds: [...found.everywhere.userIds, ...own.userIds] });
  };
  const visit = (node: unknown, at: { key: string; people: KnownPeople }): unknown => {
    if (typeof node === "string") {
      const keeps = ID_KEY.test(at.key) || TIME_KEY.test(at.key) || OWN_VALUE_KEY.test(at.key);
      return keeps ? node : maskKnownPeople(node, at.people);
    }
    if (Array.isArray(node)) return node.map((item) => visit(item, at));
    if (!isPlainObject(node)) return node;
    const people = inRecord(idOf(node), at.people);
    return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, visit(child, { key, people })]));
  };
  return visit(value, { key: "", people: everywhere });
};

/**
 * A copy of `value` (any JSON) without the personal data this module knows; see
 * the header. `found`: the contacts whose names to replace in its texts; by
 * default the ones `value` itself carries.
 */
export const hidePersonalFields = (value: unknown, found: PeopleFound = peopleIn(value)): unknown =>
  found.seen === 0 ? hideFields(value) : withoutPeople(hideFields(value), found);
