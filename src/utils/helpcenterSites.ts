// A help center site as the MCP tools return it, from GET /helpcenter/sites.

type SiteRow = {
  id?: unknown;
  name?: unknown;
  isDefault?: unknown;
  url?: unknown;
  access?: { mode?: unknown } | null;
  layout?: unknown;
  collectionCount?: unknown;
  articleCount?: unknown;
  isMessengerSite?: unknown;
  config?: { localization?: unknown } | null;
} | null | undefined;

const isLanguageCode = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** The language codes a site serves, its default first; content under any other code shows blank there. */
const siteLanguages = (site: SiteRow): string[] => {
  const localization = site?.config?.localization;
  if (!Array.isArray(localization)) return [];
  const codes = localization.map((entry: { language?: unknown } | null) => entry?.language).filter(isLanguageCode);
  return [...new Set(codes)];
};

/**
 * A help center site as agents need it: which ids exist, what each one is and
 * which languages it serves. Drops the stored config, hosts, password state and audience filter.
 */
export const slimSite = (site: SiteRow): Record<string, unknown> => {
  const languages = siteLanguages(site);
  return {
    id: site?.id ?? null,
    name: site?.name ?? "",
    isDefault: site?.isDefault === true,
    url: site?.url ?? null,
    accessMode: site?.access?.mode ?? "public",
    layout: site?.layout ?? null,
    collectionCount: site?.collectionCount ?? 0,
    articleCount: site?.articleCount ?? 0,
    isMessengerSite: site?.isMessengerSite === true,
    languages,
    defaultLanguage: languages[0] ?? null,
  };
};
