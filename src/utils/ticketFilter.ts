// The ticket filter find_tickets and bulk_update_tickets share, as the REST list and the bulk route take it.
import type { z } from "zod";
import type { FindTicketsArgs } from "../schemas/ticket.schema.js";
import type { BulkTicketFilter } from "../schemas/toolbox.schema.js";
import { buildParams } from "./api.js";
import { type BoardContext, resolvePriorityFilter } from "./boardMeta.js";

/** The query of GET /tickets for a find_tickets call. */
export const findTicketsParams = (args: z.infer<typeof FindTicketsArgs>, board: BoardContext): Record<string, unknown> =>
  buildParams({
    skip: args.skip,
    limit: args.limit,
    status: args.status,
    type: args.type,
    // As JSON: a plain query value is split at its commas.
    filter: args.title ? JSON.stringify({ title: args.title }) : undefined,
    // The query parser filters on raw ticket fields: the assignee lives on
    // `processingUser`; an `assignee` key silently matches nothing.
    processingUser: args.processingUser,
    // The filter matches the stored key: titles / lowercase → keys.
    priority: resolvePriorityFilter(board, args.priority),
    tags: args.tags,
    sort: args.sort,
    // The parser rejoins `${key}=${value}`, so the key "createdAt>" becomes
    // "createdAt>=value": an inclusive ($gte/$lte) bound.
    "createdAt>": args.createdAtFrom,
    "createdAt<": args.createdAtTo,
    "updatedAt>": args.updatedAtFrom,
    "updatedAt<": args.updatedAtTo,
    // Archived and live tickets together (archived=true would mean archived only).
    ignoreArchived: args.includeArchived ? "true" : undefined,
  });

/**
 * The bulk route's "all matching" selection for a filter: live tickets of one lane, as find_tickets lists them.
 * The Server counts the same tickets for its approval card (bulkTicketFilter.logic): change both together.
 */
export const bulkQueryOf = ({ type, status, title, tags, processingUser, createdAtFrom, createdAtTo }: z.infer<typeof BulkTicketFilter>) => {
  const createdAt = buildParams({ $gte: createdAtFrom, $lte: createdAtTo });
  const conditions = buildParams({
    title,
    processingUser,
    tags: tags?.length ? { $in: tags } : undefined,
    createdAt: Object.keys(createdAt).length ? createdAt : undefined,
    // GET /tickets adds this for bot conversations, the bulk route does not.
    humanInteraction: type === "BOT" ? { $in: [null, true] } : undefined,
  });
  return { type, status, filter: JSON.stringify(conditions) };
};

/** Splits the items into groups of `size` for the bulk endpoint. Every item is in one group; the last group may be shorter. */
export const inGroups = <T>(items: readonly T[], size: number): T[][] => {
  const groups: T[][] = [];
  for (let start = 0; start + size <= items.length; start += size) groups.push(items.slice(start, start + size));
  return groups;
};
// live check: push 3
// push 4
