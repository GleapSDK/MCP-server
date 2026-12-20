import { z } from "zod";

/**
 * Kai Code's look into the reporting customer's own workspace, on Gleap's own
 * tickets (Server `gleapcode/customer-records/agent/lookup`). Whose workspace
 * is read comes from the ticket's signed customer, never from these arguments.
 */
export const GetCustomerRecordsArgs = z.object({
  email: z.string().trim().email().max(320).optional().describe("The contact's email address. Pass this or userId, not both."),
  userId: z.string().trim().min(1).max(320).optional().describe("The contact's user id, as the customer's app identifies it. Pass this or email, not both."),
});
