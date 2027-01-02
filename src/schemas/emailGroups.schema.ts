import { z } from "zod";

export const GetEmailGroupsArgs = z.object({}).strict();

/** The group a marketing email belongs to, on the tools that write emails. */
export const emailGroup = z.string().trim().min(1).max(64).describe(
  "Id of the email group this email belongs to (from get_email_groups): the kind of email its unsubscribe link stops. " +
  "Pick the one that fits the content, e.g. outages for an outage notice. An email without one belongs to the project's first group, normally Newsletter.",
);
