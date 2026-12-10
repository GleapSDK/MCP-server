import { looksLikeCardNumber } from "./telemetryRedaction.js";

/**
 * The pattern scan of a connection that hides personal data (personalDataMode.ts):
 * email addresses, phone numbers, card numbers and IPv4 addresses in free text
 * become a placeholder, so a model can still read the sentence around them.
 *
 * The patterns find what has a shape. A postal address has none and stays:
 * the fields that carry those are handled by key (personalDataFields.ts), and
 * the tools that can show people are refused.
 *
 * A name has no shape, but Gleap knows the names and user ids of the contacts
 * an answer is about: `knownPeople` takes those, and `maskKnownPeople` replaces
 * them where a text names them (Kai's reply "…, Sara.", a finding, a summary,
 * a link). A name nobody told this module stays.
 *
 * A phone number counts only where its shape is its own: with a country
 * prefix, with a leading zero, or as a North American number in groups. A
 * plain run of digits or other groups of digits stay, because order numbers,
 * invoice numbers and timestamps look the same and a model needs those.
 * IPv6 addresses are not found.
 *
 * Every pattern quantifier is bounded and every pattern is pinned to its first
 * character by a lookbehind, so a long run of letters or digits is scanned in
 * linear time; names are looked up word by word. Leaf module: no I/O.
 */

export const EMAIL_PLACEHOLDER = "[email]";
export const PHONE_PLACEHOLDER = "[phone]";
export const CARD_PLACEHOLDER = "[card]";
export const IP_PLACEHOLDER = "[ip]";

export type MaskOptions = {
  /** Links: numbers in a path are ids, not phone numbers. */
  emailsOnly?: boolean;
  /** Version fields: `1.12.0.3` is a build, not an address. */
  keepIps?: boolean;
};

// `%40` is the @ of an address inside a link.
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}(?:@|%40)[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g;

const CARD = /(?<![\w-])(?:\d[ -]?){12,18}\d(?![\w-])/g;

// Not after `Name/`: `Chrome/120.0.0.0` in a user agent is a version.
const IPV4 = /(?<![\w.])(?<![A-Za-z]\/)(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g;

// +43 660 1234567, 0049 30 123456 78
const PHONE_INTERNATIONAL = /(?<![\w+.,])(?:\+|00)[1-9](?:[ \t./()-]{0,2}\d){6,14}(?!\w)/g;

// 015112345678: a national number written without separators.
const PHONE_NATIONAL_RUN = /(?<![\w.,+/-])0\d{9,13}(?![\w.,-])/g;

// (555) 123-4567, 555-123-4567: a North American number, three digits, three, four.
const PHONE_NORTH_AMERICAN = /(?<![\w/.+-])(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\w:-])/g;

// 0660/123 45 67: a national number in groups, which starts with a zero. A date can too, so looksLikePhoneNumber decides.
const PHONE_NATIONAL_GROUPED = /(?<![\w/.+,-])0\d{1,4}(?:[ \t./-]{1,2}\d{2,8}){1,4}(?![\w:-])/g;

const STARTS_WITH_DATE =
  /^(?:(?:19|20)\d{2}[ ./-]\d{1,2}[ ./-]\d{1,2}|\d{1,2}[ ./-]\d{1,2}[ ./-](?:19|20)\d{2})(?!\d)/;

const MIN_PHONE_DIGITS = 9;
const MAX_PHONE_DIGITS = 15;

const looksLikePhoneNumber = (candidate: string): boolean => {
  const digits = candidate.replace(/\D/g, "").length;
  return digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS && !STARTS_WITH_DATE.test(candidate);
};

const looksLikeIpv4 = (candidate: string): boolean => candidate.split(".").every((part) => Number(part) <= 255);

const HAS_CANDIDATE = /[@\d]/;

/** `text` with every email address, phone number, card number and IPv4 address replaced by its placeholder. */
export const maskPersonalText = (text: string, options: MaskOptions = {}): string => {
  if (!text || !HAS_CANDIDATE.test(text)) return text;
  const withoutEmails = text.replace(EMAIL, EMAIL_PLACEHOLDER);
  if (options.emailsOnly) return withoutEmails;
  const withoutCards = withoutEmails.replace(CARD, (match) => (looksLikeCardNumber(match) ? CARD_PLACEHOLDER : match));
  const withoutIps = options.keepIps
    ? withoutCards
    : withoutCards.replace(IPV4, (match) => (looksLikeIpv4(match) ? IP_PLACEHOLDER : match));
  return withoutIps
    .replace(PHONE_INTERNATIONAL, PHONE_PLACEHOLDER)
    .replace(PHONE_NATIONAL_RUN, PHONE_PLACEHOLDER)
    .replace(PHONE_NORTH_AMERICAN, PHONE_PLACEHOLDER)
    .replace(PHONE_NATIONAL_GROUPED, (match) => (looksLikePhoneNumber(match) ? PHONE_PLACEHOLDER : match));
};

export const NAME_PLACEHOLDER = "[name]";
export const USER_ID_PLACEHOLDER = "[user id]";

/** The names and user ids of contacts, as the Gleap API stores them. */
export type Contacts = { names: readonly string[]; userIds: readonly string[] };

/** Contacts ready to be found in text: see knownPeople. */
export type KnownPeople = {
  /** Name parts found in any letter case, in lower case. */
  anyCase: ReadonlySet<string>;
  /** Name parts found only as written here: short ones and ones that are also common words. */
  asWritten: ReadonlySet<string>;
  /** Whole names of several words, any case, also joined by a dot, dash or underscore. */
  phrases: RegExp | null;
  /** Names in a script that writes no spaces, found anywhere. */
  anywhere: RegExp | null;
  /** Parts of two letters ("Ed", "Li"), found after a greeting or as an address ("…, Ed."). */
  addressed: RegExp | null;
  userIds: RegExp | null;
};

// What a contact is called that is no name: a kind of visitor, a department an email came from, Gleap's own agent, and
// this module's placeholders. Alone they stay; a whole name made of them is still replaced as a phrase.
const NOT_A_NAME = new Set([
  "user", "users", "guest", "anonymous", "visitor", "unknown", "customer", "client", "contact", "test", "tester", "testing",
  "demo", "admin", "administrator", "support", "team", "system", "agent", "bot", "kai", "gleap", "null", "undefined", "none",
  "billing", "accounts", "accounting", "payable", "sales", "info", "office", "service", "services", "help", "helpdesk",
  "noreply", "reply", "mail", "hello", "marketing", "finance", "invoice", "invoices", "order", "orders", "shop", "store",
  "name", "email", "phone", "card", "hidden",
  "用户", "用戶", "游客", "遊客", "访客", "訪客", "客户", "客戶", "匿名", "ユーザー", "ゲスト", "사용자", "손님", "고객",
]);
// Between two other words of a name these are particles ("Anna von Berg"); first or last they are a name ("Van Nguyen").
const PARTICLES = new Set(["von", "van", "der", "den", "des", "del", "dos", "das", "de", "la", "le", "da", "di", "bin", "ben", "al", "el"]);
// Words of every other sentence. As a word of a handle ("the_real_john") they are no name at all.
const EVERYDAY_WORDS = new Set([
  "das", "der", "den", "dem", "des", "van", "von", "the", "and", "for", "are", "was", "not", "but", "you", "all", "can",
  "her", "his", "one", "our", "out", "get", "has", "him", "how", "man", "new", "now", "old", "see", "two", "way", "who",
  "boy", "did", "its", "let", "put", "say", "she", "too", "use", "main", "data", "link", "list", "form", "note", "open",
]);
// Names that are also everyday words. Replaced only when capitalized: "Mark wrote", not "mark as done" or "I will".
const ALSO_A_WORD = new Set([
  "will", "mark", "may", "april", "june", "august", "rose", "grace", "hope", "faith", "joy", "bill", "art", "max", "rich",
  "page", "penny", "sunny", "summer", "autumn", "dawn", "eve", "pat", "rob", "sue", "frank", "miles", "chase", "dean",
  "earl", "grant", "lane", "reed", "stone", "wade", "young", "king", "long", "white", "black", "brown", "green", "gray",
  "grey", "baker", "cook", "hill", "wood", "banks", "rivers", "price", "best", "case", "day", "field", "fox", "hall",
  "hand", "hart", "head", "key", "law", "love", "moon", "north", "west", "east", "south", "park", "rice", "small", "snow",
  "strong", "swift", "wise", "worth", "bell", "bird", "bush", "cross", "drew", "ford", "glass", "gold", "hunt", "jean",
  "major", "post", "power", "read", "rich", "short", "storm", "sharp", "savage", "weeks", "winter", "more", "little",
  ...EVERYDAY_WORDS,
]);
const GREETINGS = "Hi|Hello|Hey|Dear|Hallo|Hola|Bonjour|Ciao|Thanks|Thank you|Danke|Sorry|Mr|Mrs|Ms|Herr|Frau";

const SHORT_PART = 2;
const ANY_CASE_FROM = 4;
const MAX_NAME_LENGTH = 80;
const MAX_ALTERNATIVES = 200;
const MAX_USER_IDS = 300;
// A user id that is a plain word has to be long, and one that is only digits too: "test", "42" and "1234" are everywhere.
const MIN_USER_ID = 4;
const MIN_WORD_USER_ID = 8;
const MIN_NUMERIC_USER_ID = 6;

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const HAS_LETTER = /\p{L}/u;
const NO_SPACES_SCRIPT = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;
// "Sara", "Anne-Marie", "O'Neil": letters only. A token with a digit, dot or underscore is a handle ("gleap_devs",
// "dom99"); one with a dash cannot be told from "Anne-Marie" and counts as a name.
const PLAIN_WORD = /^[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*$/u;
// What a name's tokens are split at: spaces and every sign a name or a handle is not written with ("Smith,John").
const BETWEEN_TOKENS = /[^\p{L}\p{M}\p{N}._'’-]+/u;
const EDGE_PUNCTUATION = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;
const HAS_DIGIT = /\p{N}/u;
const BETWEEN_NAME_WORDS = "[\\s._-]+";
const NOT_PART_OF_A_WORD = "(?![\\p{L}\\p{M}\\p{N}])";
const NOT_AFTER_A_WORD = "(?<![\\p{L}\\p{M}\\p{N}])";
// "Sara Miller", "sara.miller" and "sara_miller" are one name; "…, Sara. Miller wrote" are two.
const NAMES_IN_A_ROW = /\[name\](?:(?: {1,2}|[._-])\[name\])+/g;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

const oneOf = (alternatives: string[], limit: number): string =>
  [...new Set(alternatives)]
    .sort((a, b) => b.length - a.length)
    .slice(0, limit)
    .join("|");

const isUserId = (id: string): boolean => {
  if (id.includes("@") || id.length > MAX_NAME_LENGTH || NOT_A_NAME.has(id.toLowerCase())) return false;
  if (/^\d+$/.test(id)) return id.length >= MIN_NUMERIC_USER_ID;
  return id.length >= (/[\d._:|/-]/.test(id) ? MIN_USER_ID : MIN_WORD_USER_ID);
};

/** The words of one name that name the person, particles and labels left out. */
const namePartsOf = (words: string[]): string[] =>
  words.filter((word, index) => {
    const lower = word.toLowerCase();
    const isParticle = PARTICLES.has(lower) && index > 0 && index < words.length - 1;
    return HAS_LETTER.test(word) && !isParticle && !NOT_A_NAME.has(lower);
  });

type Lookups = { anyCase: Set<string>; asWritten: Set<string>; phrases: string[]; anywhere: string[]; addressed: string[] };

const addNamePart = (part: string, into: Lookups): void => {
  const lower = part.toLowerCase();
  if (NO_SPACES_SCRIPT.test(part)) {
    if (part.length >= SHORT_PART) into.anywhere.push(part);
  } else if (part.length <= SHORT_PART) into.addressed.push(part, capitalized(part));
  else if (ALSO_A_WORD.has(lower)) into.asWritten.add(capitalized(lower));
  else if (part.length >= ANY_CASE_FROM) into.anyCase.add(lower);
  else into.asWritten.add(part).add(capitalized(lower)).add(part.toUpperCase());
};

/**
 * A word of a handle where it reads as a name: capitalized, and as it is
 * written ("McGregor"). Two letters only where somebody is addressed ("Hi
 * Ed,"). One letter, an everyday word or a word with a digit ("m92") never.
 */
const addHandleWord = (word: string, into: Lookups): void => {
  const lower = word.toLowerCase();
  if (HAS_DIGIT.test(word) || word.length < SHORT_PART || EVERYDAY_WORDS.has(lower)) return;
  if (word.length === SHORT_PART) {
    into.addressed.push(capitalized(lower));
    return;
  }
  into.asWritten.add(capitalized(lower));
  if (word !== lower && word !== word.toUpperCase()) into.asWritten.add(word);
};

/**
 * A handle names its owner as a whole. One word ("dom99") is looked up like a
 * name part. Of several words ("sara.miller", "john_smith_92") the whole is a
 * phrase, and the words count only where they read as a name: "Sara" is
 * replaced, "the dark mode" is not. A script without spaces has no capital
 * letter to tell by, so next to a number its words are no names alone.
 */
const addHandle = (handle: string, into: Lookups): void => {
  if (!HAS_LETTER.test(handle)) return;
  const words = handle.match(WORD) ?? [];
  if (words.length === 1) return addNamePart(words[0], into);
  into.phrases.push(words.join(BETWEEN_NAME_WORDS));
  const numbered = HAS_DIGIT.test(handle);
  for (const word of namePartsOf(words)) {
    if (!NO_SPACES_SCRIPT.test(word)) addHandleWord(word, into);
    else if (!numbered) addNamePart(word, into);
  }
};

const addName = (name: string, into: Lookups): void => {
  const words = name.match(WORD) ?? [];
  if (words.length > 1) into.phrases.push(words.join(BETWEEN_NAME_WORDS));
  if (words.every((word) => NO_SPACES_SCRIPT.test(word))) into.anywhere.push(words.join(""));
  const plain: string[] = [];
  for (const token of name.split(BETWEEN_TOKENS).map((part) => part.replace(EDGE_PUNCTUATION, ""))) {
    if (PLAIN_WORD.test(token)) plain.push(...(token.match(WORD) ?? []));
    else if (token) addHandle(token, into);
  }
  for (const part of namePartsOf(plain)) addNamePart(part, into);
};

/**
 * Contacts as what to look for in a text. A name part of four letters or more
 * is found in any case ("Sara", "sara", "SARA"); a shorter one, or one that is
 * also an everyday word, only capitalized ("Wei", "Mark"); one of two letters
 * only where somebody is addressed ("Hi Ed,"). A whole name is found as a
 * phrase whatever its words are ("Test User", "Ed Miller", "sara_miller"),
 * and a handle ("gleap_devs", "dom99") as a whole, its words only capitalized.
 * A name that is an email address is left to the pattern scan.
 */
export const knownPeople = (contacts: Contacts): KnownPeople => {
  const found: Lookups = { anyCase: new Set(), asWritten: new Set(), phrases: [], anywhere: [], addressed: [] };
  for (const raw of contacts.names) {
    const name = typeof raw === "string" ? raw.trim() : "";
    if (name && name.length <= MAX_NAME_LENGTH && !name.includes("@")) addName(name, found);
  }
  const userIds = contacts.userIds.map((id) => (typeof id === "string" ? id.trim() : "")).filter(isUserId);
  const short = oneOf(found.addressed, MAX_ALTERNATIVES);
  const regex = (source: string, flags: string): RegExp | null => (source ? new RegExp(source, flags) : null);
  const phrases = oneOf(found.phrases, MAX_ALTERNATIVES);
  const anywhere = oneOf(found.anywhere, MAX_ALTERNATIVES);
  const ids = oneOf(userIds.map(escaped), MAX_USER_IDS);
  return {
    anyCase: found.anyCase,
    asWritten: found.asWritten,
    phrases: regex(phrases && `${NOT_AFTER_A_WORD}(?:${phrases})${NOT_PART_OF_A_WORD}`, "giu"),
    anywhere: regex(anywhere && `(?:${anywhere})`, "gu"),
    addressed: regex(
      short && `(?:(?<=${NOT_AFTER_A_WORD}(?:${GREETINGS}),?\\s{1,2})(?:${short})${NOT_PART_OF_A_WORD}|(?<=,\\s)(?:${short})(?=[.!?,]))`,
      "gu",
    ),
    userIds: regex(ids && `${NOT_AFTER_A_WORD}(?:${ids})${NOT_PART_OF_A_WORD}`, "gu"),
  };
};

const knowsNobody = (people: KnownPeople): boolean =>
  people.anyCase.size === 0 && people.asWritten.size === 0 && !people.phrases && !people.anywhere && !people.addressed && !people.userIds;

const withoutNames = (text: string, pattern: RegExp | null): string => (pattern ? text.replace(pattern, NAME_PLACEHOLDER) : text);

/**
 * `text` with the known contacts' names and user ids replaced. Whole words
 * only: "Sarah" is not "Sara". Every word is looked up once, so the time does
 * not grow with the number of contacts.
 */
export const maskKnownPeople = (text: string, people: KnownPeople): string => {
  if (!text || knowsNobody(people)) return text;
  const withoutIds = people.userIds ? text.replace(people.userIds, USER_ID_PLACEHOLDER) : text;
  const withoutWholeNames = withoutNames(withoutNames(withoutIds, people.phrases), people.anywhere);
  return withoutNames(withoutWholeNames, people.addressed)
    .replace(WORD, (word) => (people.asWritten.has(word) || people.anyCase.has(word.toLowerCase()) ? NAME_PLACEHOLDER : word))
    .replace(NAMES_IN_A_ROW, NAME_PLACEHOLDER);
};
