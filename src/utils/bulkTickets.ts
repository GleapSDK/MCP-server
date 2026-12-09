// bulk_update_tickets (tools/toolbox.tool.ts): the argument each action needs, and the sentence its result reads as.
import type { z } from "zod";
import type { BulkUpdateTicketsArgs } from "../schemas/toolbox.schema.js";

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
