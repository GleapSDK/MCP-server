import { looksLikeCardNumber } from "./telemetryRedaction.js";

/**
 * The pattern scan of a connection that hides personal data (personalDataMode.ts):
 * email addresses, phone numbers, card numbers and IPv4 addresses in free text
 * become a placeholder, so a model can still read the sentence around them.
 *
 * It finds what has a shape. A name, a postal address or a customer's own user
 * id inside a sentence has none and stays: the fields that carry those are
 * handled by key (personalDataFields.ts), and the tools that can show people
 * are refused.
 *
 * A phone number counts only where its shape is its own: with a country
 * prefix, with a leading zero, or as a North American number in groups. A
 * plain run of digits or other groups of digits stay, because order numbers,
 * invoice numbers and timestamps look the same and a model needs those.
 * IPv6 addresses are not found.
 *
 * Every quantifier is bounded and every pattern is pinned to its first
 * character by a lookbehind, so a long run of letters or digits is scanned in
 * linear time. Leaf module: no I/O.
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
