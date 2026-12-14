import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import {
  GetCompaniesArgs,
  GetCompanyArgs,
  UpdateCompanyArgs,
} from "../schemas/company.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import {
  buildParams,
  gleapGet,
  gleapPut,
  validationErrorResponse,
} from "../utils/api.js";
import {
  projectList,
  projectSingle,
  slimCompany,
} from "../utils/projections.js";

const COMPANY_LIST_TYPE = "company_list";

// External companyIds are customer-chosen and can contain '/', '#' or '?'
// (domains are a common choice) — always encode them into the path.
const companyPath = (companyId: string): string =>
  `/companies/${encodeURIComponent(companyId)}`;

/**
 * The owner a successful update asked for but did not get, or null. The API
 * ignores an owner who is not a project member and still saves the rest, so
 * only the saved company shows whether it was set.
 */
const ignoredOwner = (
  response: GleapApiResponse,
  asked: { owner?: string | null; ownerEmail?: string | null },
): string | null => {
  const wanted = asked.owner ?? asked.ownerEmail;
  if (response.isError === true || typeof wanted !== "string" || wanted.trim() === "") return null;
  const company: unknown = response.structuredContent;
  const key = asked.owner ? "owner" : "ownerEmail";
  const saved = company && typeof company === "object" && key in company ? `${Reflect.get(company, key) ?? ""}` : "";
  return saved.toLowerCase() === wanted.trim().toLowerCase() ? null : wanted;
};

const updateCompany = async ({
  companyId,
  name,
  plan,
  domain,
  value,
  address,
  customData,
  owner,
  ownerEmail,
}: z.infer<typeof UpdateCompanyArgs>): Promise<GleapApiResponse> => {
  if (owner !== undefined && ownerEmail !== undefined) {
    return validationErrorResponse(
      "Pass owner or ownerEmail, not both: owner takes a teammate's user id, ownerEmail their email address.",
    );
  }
  const body = {
    ...buildParams({ name, plan, domain, value, address, customData }),
    // Kept when null: null removes the owner, and buildParams drops nulls.
    ...(owner !== undefined ? { owner } : {}),
    ...(ownerEmail !== undefined ? { ownerEmail } : {}),
  };
  // This route is an UPSERT: an empty body still creates a nameless company
  // and rewrites `lastSeenAt`, which reorders the (last-seen-sorted) company
  // list and destroys the "a contact of this company was active" meaning of
  // that field. An attribute-less call is never what the caller wanted.
  if (Object.keys(body).length === 0) {
    return validationErrorResponse(
      `Nothing to update: pass at least one of name, plan, domain, value, address, customData, owner or ownerEmail. To read a company without changing it, use get_company.`,
    );
  }
  const response = await gleapPut(companyPath(companyId), body);
  const ignored = ignoredOwner(response, { owner, ownerEmail });
  if (ignored === null) return response;
  return validationErrorResponse(
    `The company was saved, but its owner was not set: '${ignored}' is not a member of this project. Find the teammate's email or id with get_users, then call update_company again with only ownerEmail or owner.`,
  );
};

export const registerCompanyTools = (server: McpServer) => {
  server.registerTool(
    "get_companies",
    {
      title: "Get Companies",
      description:
        "List the project's companies (organisations), most recently seen first, optionally filtered by a name search. Each row carries two identifiers: `id` (the Gleap id — what pipeline tools take as recordId) and `companyId` (the external id your app sends via the SDK — what get_company/update_company take), and the account owner (`owner`: the teammate's user id, `ownerEmail`; null when none). Returns summaries; call get_company for the full record including custom data.",
      inputSchema: GetCompaniesArgs.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ search, skip, limit }): Promise<GleapApiResponse> => {
      const response = await gleapGet("/companies", {
        params: buildParams({ search, skip, limit }),
        listType: COMPANY_LIST_TYPE,
      });
      return projectList(response, slimCompany);
    },
  );

  server.registerTool(
    "get_company",
    {
      title: "Get Company",
      description:
        "Get one company by its external companyId (the identifier your app sends via the SDK — not the Gleap `id`), including address and custom data. To find contacts belonging to it, use get_contacts with the same companyId.",
      inputSchema: GetCompanyArgs.shape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ companyId }): Promise<GleapApiResponse> => {
      const response = await gleapGet(companyPath(companyId));
      // Companies have no `id` virtual (unlike contacts/pipelines) — the raw
      // payload carries `_id` only. Surface `id` too, so the one identifier the
      // pipeline tools need as `recordId` is present under the name every other
      // tool here uses for it.
      return projectSingle(response, (company) => ({
        id: company._id ?? null,
        ...company,
      }));
    },
  );

  server.registerTool(
    "update_company",
    {
      title: "Update Company",
      description:
        "Create or update a company by its external companyId (upsert). Only name, plan, domain, value, address, customData and the account owner are accepted; address and customData are merged into the existing values rather than replaced. Setting a non-empty name marks it authoritative, so names sent by the SDK will no longer overwrite it. The account owner is the teammate who looks after the company (workflows can assign its tickets to them): set it with ownerEmail or owner (find teammates with get_users), remove it with null. An owner who is not a member of this project is not set; the rest of the update is still saved and the call returns an error saying so.",
      inputSchema: UpdateCompanyArgs.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
      },
    },
    updateCompany,
  );
};
