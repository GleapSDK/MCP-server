// A tag filter matches whole names only, so a misspelled tag reads like "no such tickets". An empty find_tickets
// result therefore names the asked tags the project does not have, each with the project's closest ones.
import type { GleapApiResponse } from "../types/index.js";
import { gleapGetData, wrapResponse } from "./api.js";
import { failed, isRecord } from "./unknownValues.js";

const MAX_SIMILAR = 5;
/** Shorter names are contained in too many others to say anything. */
const MIN_CONTAINED_LENGTH = 4;

export interface UnknownTag {
  tag: string;
  similar: string[];
}

/** "General Questions" and "general_questions" are one name. */
const plainOf = (tag: string): string => tag.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const editDistance = (from: string, to: string): number => {
  let previous = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let i = 1; i <= from.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= to.length; j += 1) {
      const swap = (previous[j - 1] ?? 0) + (from[i - 1] === to[j - 1] ? 0 : 1);
      row.push(Math.min(swap, (previous[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1));
    }
    previous = row;
  }
  return previous[to.length] ?? 0;
};

/** How far `known` is from the asked name; null when they are not alike. */
const distanceOf = (asked: string, known: string): number | null => {
  const distance = editDistance(asked, known);
  if (distance <= Math.max(1, Math.floor(asked.length / 4))) return distance;
  const [short, long] = asked.length < known.length ? [asked, known] : [known, asked];
  return short.length >= MIN_CONTAINED_LENGTH && long.includes(short) ? distance : null;
};

/** The asked tags the project does not have, each with its closest tags, best first. */
export const unknownTagsOf = ({ asked, known }: { asked: string[]; known: string[] }): UnknownTag[] =>
  asked
    .filter((tag) => !known.includes(tag))
    .map((tag) => ({
      tag,
      similar: known
        .flatMap((name) => {
          const distance = distanceOf(plainOf(tag), plainOf(name));
          return distance === null ? [] : [{ name, distance }];
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, MAX_SIMILAR)
        .map(({ name }) => name),
    }));

const labelsOf = (project: unknown): string[] => {
  const tags = isRecord(project) && Array.isArray(project.feedbackTags) ? project.feedbackTags : [];
  return tags.flatMap((tag) => (isRecord(tag) && typeof tag.label === "string" && tag.label ? [tag.label] : []));
};

/** The asked tags this project does not have; none when its tag list cannot be read (the search result stands alone). */
const readUnknownTags = async (asked: string[]): Promise<UnknownTag[]> => {
  const project = await gleapGetData("/projects/current", { quick: true });
  if ("error" in project) return [];
  const known = labelsOf(project.data);
  return known.length ? unknownTagsOf({ asked, known }) : [];
};

/** A find_tickets answer; one that found nothing also names the asked tags the project does not have. */
export const withUnknownTags = async (list: GleapApiResponse, asked: string[]): Promise<GleapApiResponse> => {
  const found = list.structuredContent;
  if (failed(list) || !isRecord(found) || found.totalCount !== 0) return list;
  const unknownTags = await readUnknownTags(asked);
  return unknownTags.length ? wrapResponse({ ...found, unknownTags }) : list;
};
