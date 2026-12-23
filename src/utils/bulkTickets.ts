// bulk_update_tickets (tools/toolbox.tool.ts): the argument each action needs, and the sentence its result reads as.
import type { z } from "zod";
import type { BulkUpdateTicketsArgs } from "../schemas/toolbox.schema.js";
import { bulkQueryOf } from "./ticketFilter.js";

type BulkArgs = z.infer<typeof BulkUpdateTicketsArgs>;

/** The argument a bulk action cannot run without, when the call lacks it. */
export const missingBulkField = (args: BulkArgs): string | null => {
  const needs: Partial<Record<BulkArgs["action"], [string, unknown]>> = {
    tag: ["tags", args.tags?.length],
    untag: ["tags", args.tags?.length],
    assign: ["userId", args.userId],
    team: ["teamId", args.teamId],
    priority: ["priority", args.priority],
    snooze: ["snoozeMinutes", args.snoozeMinutes],
  };
  const need = needs[args.action];
  return need && !need[1] ? need[0] : null;
};

type BulkSelection = { ids: string[] } | { query: ReturnType<typeof bulkQueryOf> };

/** The bulk route's selection: the named tickets (`count` of them), or all a filter matches (the route's answer counts them). */
export const bulkSelectionOf = (args: BulkArgs): { selection: BulkSelection; count: number | null } | { problem: string } => {
  const { ticketIds, filter } = args;
  const missing = missingBulkField(args);
  if (missing) return { problem: `${args.action} needs ${missing}.` };
  if (ticketIds && filter) return { problem: "Give either ticketIds or filter, not both." };
  if (filter) return { selection: { query: bulkQueryOf(filter) }, count: null };
  if (!ticketIds) return { problem: "Say which tickets: ticketIds, or a filter that matches them." };
  const ids = [...new Set(ticketIds)];
  return { selection: { ids }, count: ids.length };
};

export const NO_TICKET_MATCHED = "Nothing changed: no live ticket matches this filter, or the person may not change tickets on that board. Check the fields with find_tickets.";

/**
 * The tags in the order they are changed. A filter is read again for every tag, so the tags it looks for come off last:
 * without them the remaining tags would find no ticket.
 */
const tagsInOrder = ({ action, tags = [], filter }: BulkArgs): string[] => {
  const filtered = action === "untag" ? (filter?.tags ?? []) : [];
  return [...tags.filter((tag) => !filtered.includes(tag)), ...tags.filter((tag) => filtered.includes(tag))];
};

/** What each bulk request writes: one request per tag, one for any other action. */
export const bulkPayloadsOf = (args: BulkArgs): Array<Record<string, unknown>> => {
  switch (args.action) {
    case "tag":
    case "untag":
      return tagsInOrder(args).map((tag) => ({ tag }));
    case "assign":
      return [{ processingUser: args.userId }];
    case "team":
      return [{ processingTeam: args.teamId }];
    case "priority":
      return [{ priority: args.priority }];
    case "snooze":
      // The bulk route snoozes for a duration in seconds, like the single snooze.
      return [{ duration: (args.snoozeMinutes ?? 0) * 60 }];
    default:
      return [{}];
  }
};

export type BulkResultRow = { tag?: string; matched: number; changed: number; skipped: number };

const BULK_SKIP_REASON = "already done or not possible on their board";
// Tags match exactly (case and spaces), so a skipped untag is most often a tag spelled another way.
const SKIP_REASONS: Partial<Record<BulkArgs["action"], string>> = {
  untag: "did not have this exact tag: check its spelling with find_tickets",
};

/** The sentence of a tag action's row; every other action reads "Changed ...". */
const TAG_SENTENCES: Partial<Record<BulkArgs["action"], (tickets: string, tag: string) => string>> = {
  tag: (tickets, tag) => `Tagged ${tickets} with "${tag}"`,
  untag: (tickets, tag) => `Took "${tag}" off ${tickets}`,
};

/** What a bulk call changed: one sentence per tag for tag and untag (each tag is its own request), else one sentence. */
export const bulkResultMessage = (args: { action: BulkArgs["action"]; results: BulkResultRow[]; total: number }): string =>
  args.results
    .map((row) => {
      const tickets = `${row.changed} ${row.changed === 1 ? "ticket" : "tickets"} of ${args.total}`;
      const sentence = TAG_SENTENCES[args.action]?.(tickets, row.tag ?? "") ?? `Changed ${tickets}`;
      const skipped = row.skipped ? ` (${row.skipped} skipped: ${SKIP_REASONS[args.action] ?? BULK_SKIP_REASON})` : "";
      return `${sentence}${skipped}.`;
    })
    .join(" ");
