import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { GetEmailGroupsArgs } from "../schemas/emailGroups.schema.js";
import { gleapGet } from "../utils/api.js";

export const registerEmailGroupTools = (server: McpServer) => {
  server.registerTool("get_email_groups", {
    title: "Get Email Groups",
    description:
      "List the project's email groups: the kinds of email a reader can leave one by one. Every project starts with Newsletter, Announcements, and Outages and security. " +
      "Every marketing email belongs to one group, and its unsubscribe link stops the emails of that group only. " +
      "Call it before you create or change an email, and pass the id of the group that fits as emailGroup (create_email, update_email, create_newsletter_draft, update_newsletter_draft). " +
      "Returns groups in order, each with id, name, leftCount (contacts who left it, null when unknown) and inUse (a live, paused or draft email uses it); an email without a group belongs to the first one. " +
      "Read-only: groups are added, renamed and removed in the Gleap dashboard.",
    inputSchema: GetEmailGroupsArgs.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async () => gleapGet("/email-groups"));
};
