/** Reading API data typed as unknown, without a cast. */

import type { GleapApiResponse } from "../types/index.js";

export const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A finite number, or 0. */
export const countOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** The API call failed: an error envelope, or a body that says error. */
export const failed = (response: GleapApiResponse): boolean =>
  response.isError === true || (isRecord(response.structuredContent) && response.structuredContent.error === true);
