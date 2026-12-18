import { isPlainObject } from "./shareTokenRedaction.js";

const MAX_SITE_LANGUAGES = 100;
const MAX_LANGUAGE_CODE_LENGTH = 35;

const isLanguageCode = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_LANGUAGE_CODE_LENGTH;

/** The language codes a site shows, its default first, as stored (`nl-be`, `de`). */
const siteLanguagesOf = (config: unknown): string[] => {
  const localization = isPlainObject(config) ? config.localization : undefined;
  if (!Array.isArray(localization)) return [];
  return localization
    .map((entry: unknown) => (isPlainObject(entry) ? entry.language : undefined))
    .filter(isLanguageCode)
    .slice(0, MAX_SITE_LANGUAGES);
};

const numberOr0 = (value: unknown): number => (typeof value === "number" ? value : 0);

/**
 * A help center site as agents need it: which ids exist, what each one is and which
 * language codes its content is keyed by. Drops the stored config, hosts, password state
 * and audience filter.
 */
export const slimSite = (site: unknown): Record<string, unknown> => {
  const fields = isPlainObject(site) ? site : {};
  const access = isPlainObject(fields.access) ? fields.access : {};
  return {
    id: fields.id ?? null,
    name: fields.name ?? "",
    isDefault: fields.isDefault === true,
    url: fields.url ?? null,
    accessMode: access.mode ?? "public",
    layout: fields.layout ?? null,
    collectionCount: numberOr0(fields.collectionCount),
    articleCount: numberOr0(fields.articleCount),
    isMessengerSite: fields.isMessengerSite === true,
    languages: siteLanguagesOf(fields.config),
  };
};
