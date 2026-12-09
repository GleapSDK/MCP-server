// get_knowledge_gaps (tools/toolbox.tool.ts): what the tool keeps of the suggestions on Knowledge > Overview in Gleap
// (GET /knowledgeoverview/suggestions, the biggest effect first).

/** Suggestions returned, the top first: the page shows three and seldom holds more than a dozen. */
const MAX_SUGGESTIONS = 20;
/** Evidence tickets per suggestion: enough to read a few with get_ticket. */
const MAX_TICKETS = 5;
const TITLE_CHARS = 200;
const REASON_CHARS = 400;
const EXCERPT_CHARS = 300;

type Row = Record<string, unknown>;

export type OverviewSuggestions = { suggestions: Row[]; suggestionsOpen: number };

const isRecord = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value);

const clip = (text: unknown, max: number): string => {
  const value = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

const countOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

// The API's effect types: a gain counts conversations of this week, a risk the answers that may be wrong.
const EFFECT = { gain: "gain", risk: "risk" } as const;

const effectOf = (effect: unknown): Row =>
  isRecord(effect) && effect.type === EFFECT.risk
    ? { type: EFFECT.risk, answers: countOf(effect.answers) }
    : { type: EFFECT.gain, conversationsPerWeek: countOf(isRecord(effect) ? effect.conversationsPerWeek : 0) };

const sideOf = (side: unknown): Row | null =>
  isRecord(side) ? { type: side.type ?? null, title: clip(side.title, TITLE_CHARS), excerpt: clip(side.excerpt, EXCERPT_CHARS) } : null;

const conflictOf = (conflict: unknown): Row | null => {
  const a = isRecord(conflict) ? sideOf(conflict.a) : null;
  const b = isRecord(conflict) ? sideOf(conflict.b) : null;
  return a && b ? { a, b } : null;
};

const suggestionOf = (item: Row): Row => {
  const conflict = conflictOf(item.conflict);
  const tickets = Array.isArray(item.evidenceTicketIds) ? item.evidenceTicketIds : [];
  return {
    id: item.id ?? null,
    kind: item.kind ?? null,
    title: clip(item.title, TITLE_CHARS),
    reason: clip(item.reason, REASON_CHARS),
    topic: isRecord(item.topic) && typeof item.topic.name === "string" ? item.topic.name : null,
    effect: effectOf(item.effect),
    ticketIds: tickets.filter((id) => typeof id === "string").slice(0, MAX_TICKETS),
    ...(typeof item.contentSuggestionId === "string" ? { contentSuggestionId: item.contentSuggestionId } : {}),
    ...(typeof item.connectorKey === "string" ? { connectorKey: item.connectorKey } : {}),
    ...(conflict ? { conflict } : {}),
  };
};

/** The Overview's open suggestions in its order; a body that is not the list reads as none. */
export const overviewSuggestionsOf = (body: unknown): OverviewSuggestions => {
  const items = isRecord(body) && Array.isArray(body.items) ? body.items.filter(isRecord) : [];
  const open = isRecord(body) ? body.openCount : null;
  return {
    suggestions: items.slice(0, MAX_SUGGESTIONS).map(suggestionOf),
    suggestionsOpen: typeof open === "number" ? open : items.length,
  };
};

/** Why the suggestions are left out, for the model: a 403 is the missing right, anything else is not the caller's doing. */
export const suggestionsUnavailableOf = (status: unknown): string =>
  status === 403
    ? "Left out: the connected person may not manage Kai Support's knowledge sources in Gleap."
    : "Left out: Gleap could not list them. The questions in `results` are complete.";
