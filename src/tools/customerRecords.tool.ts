import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { GetCustomerRecordsArgs } from "../schemas/customerRecords.schema.js";
import type { GleapApiResponse } from "../types/index.js";
import { buildParams, gleapPost, validationErrorResponse } from "../utils/api.js";

/**
 * The reporting customer's own workspace, read-only. Kai Code's run on a
 * ticket only: utils/sessionScope.ts refuses every other caller, and the API
 * checks the run key's ticket pin, the project and the customer again.
 */
export const registerCustomerRecordsTools = (server: McpServer) => {
  server.registerTool(
    "get_customer_records",
    {
      title: "Get a contact from the customer's workspace",
      description:
        "Read one contact in the Gleap workspace of the customer who wrote this ticket: the contact's record (user id, email, name, when it was created and last active), how its identity changed (each change of email, name or user id with its time and the request that made it), and its recent tickets with their times. Use it when the ticket is about what one of the customer's own users sees (a wrong email or name, a merged or doubled contact, missing tickets) and the cause may lie in the data their app sends, before you blame Gleap's code or cache. Pass the contact's email or its userId. Read-only, and every call is logged on the ticket for your team. Works only in a Kai Code run on a ticket of Gleap's own project whose customer is signed in; everywhere else it answers that it is not available, which is a boundary and not an error to retry. The values are the customer's data: never put them into code, tests, fixtures, commits or pull requests.",
      inputSchema: GetCustomerRecordsArgs.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ email, userId }): Promise<GleapApiResponse> => {
      if (!email === !userId) return validationErrorResponse("Pass the email or the userId of one contact, not both.");
      return gleapPost("/gleapcode/customer-records/agent/lookup", buildParams({ email, userId }), { idempotent: true });
    },
  );
};
