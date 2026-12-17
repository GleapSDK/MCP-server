import { tiptapToPlainText } from "./tiptapText.js";

// Ticket lists are for finding a ticket; get_ticket has the whole text.
const FIELD_TEXT_CHARS = 1000;

/** Cuts between words and ends with an ellipsis, so neither a model nor the personal-data scan takes it as whole. */
const shortened = (text: string): string => {
  if (text.length <= FIELD_TEXT_CHARS) return text;
  const head = text.slice(0, FIELD_TEXT_CHARS - 1);
  const lastSpace = head.lastIndexOf(" ");
  return `${lastSpace > 0 ? head.slice(0, lastSpace + 1) : head}…`;
};

const isEditorDocument = (value: unknown): boolean =>
  typeof value === "object" && value !== null && "type" in value && value.type === "doc";

/** A ticket's custom fields with each editor document (stored one node per word) as plain text. */
export const formDataAsText = (formData: unknown): unknown => {
  if (typeof formData !== "object" || formData === null || Array.isArray(formData)) return formData ?? null;
  return Object.fromEntries(
    Object.entries(formData).map(([key, value]) => [
      key,
      isEditorDocument(value) ? shortened(tiptapToPlainText(value)) : value,
    ]),
  );
};

const textOf = (record: object, key: string): string | null => {
  const value: unknown = Reflect.get(record, key);
  return typeof value === "string" && value.length > 0 ? value : null;
};

/** Who a ticket is assigned to, instead of the teammate's whole account (settings, notification choices, trial dates). */
export const assigneeSummary = (processingUser: unknown): unknown => {
  if (typeof processingUser !== "object" || processingUser === null) return processingUser;
  const name = [textOf(processingUser, "firstName"), textOf(processingUser, "lastName")].filter(Boolean).join(" ");
  return {
    id: textOf(processingUser, "id") ?? textOf(processingUser, "_id"),
    name: name || null,
    email: textOf(processingUser, "email"),
  };
};
