/** Reading API data typed as unknown, without a cast. */

export const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A finite number, or 0. */
export const countOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
