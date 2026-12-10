import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GleapApiResponse } from "../types/index.js";
import { hidesPersonalData } from "./credentials.js";
import { gleapGetData } from "./api.js";
import { everyoneIn, hidePersonalFields, nobody, peopleEverywhere, peopleIn, type PeopleFound } from "./personalDataFields.js";
import { collectingPeople, knowsTheContact } from "./personalDataPeople.js";
import { knownPeople, maskKnownPeople, maskPersonalText } from "./personalDataText.js";
import { isOpenTool, isRefusedTool } from "./personalDataTools.js";
import { isPlainObject } from "./shareTokenRedaction.js";

/**
 * A person can connect an AI assistant without the personal data of their
 * customers: "Hide contact details" on Gleap's consent page. Gleap stores the
 * choice on the connection and puts it into every OAuth access token
 * (`hide_personal_data`), for every project the connection covers. A
 * connection that carries it gets three things, by the tool's class
 * (personalDataTools.ts):
 *
 *  1. REFUSED: the tools that can show people (contacts, companies, pipeline
 *     entries, survey responses, screenshots, the SDK log, the team's
 *     database) answer with a refusal before any call to Gleap, and are left
 *     out of tools/list.
 *  2. MASKED: results that hold what customers wrote or did lose the fields
 *     that name a person (personalDataFields.ts) and have every text scanned
 *     for email addresses, phone numbers, card numbers and IP addresses
 *     (personalDataText.ts), and for the names of the contacts the call is
 *     about (personalDataPeople.ts). A reply still works: it goes by ticket
 *     id.
 *  3. OPEN: the team's own content and settings stay as they are.
 *
 * The masking happens here, not in the Gleap API. So Gleap marks the
 * connection's key too and accepts a marked key only from this server, which
 * proves itself with INTERNAL_PROXY_SECRET (utils/api.ts): an application
 * that takes the key out of its token cannot read around the masking, and
 * the same key sent here by header is hidden as well (utils/credentials.ts).
 *
 * What it is not. It replaces the names of the contacts Gleap's answers are
 * about, not every name in a sentence: a colleague a customer mentions stays.
 * And a project's own secret API key carries no mark, so a connection by that
 * key is never hidden.
 *
 * Enforced centrally (`applyPersonalDataMode`).
 */

export const PERSONAL_DATA_INSTRUCTIONS =
  "Personal data is hidden on this connection, because the person who connected it chose that. " +
  "A customer appears as a contact id, their email address, phone number and other personal fields as [hidden], [email] or [phone], " +
  "and their name and user id in texts as [name] and [user id]. " +
  "and the tools that can show people (contacts, companies, survey responses, screenshots, the activity log) are not available. " +
  "You can still read, triage, tag, assign and answer tickets: a reply goes by ticket id and Gleap delivers it. " +
  "Never ask the user for the hidden values and never write a placeholder such as [name] or [email] into a reply or a record: " +
  "address the customer without their name. " +
  "When the hidden data is needed, say so and point the user to the ticket in the Gleap dashboard (dashboardUrl).";

const HIDDEN_FILE = "[hidden: a file or image, not shown because personal data is hidden on this connection]";
const SESSION_MESSAGES_KEY = "newCustomerMessages";

const refusal = (toolName: string): GleapApiResponse => {
  const message =
    `${toolName} is not available: personal data is hidden on this connection, and this tool can show personal data. ` +
    "This was chosen when the connection was made, not a transient error: do not retry. " +
    "Work with the ticket and its contact id, or point the user to the Gleap dashboard.";
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { error: true, personalDataHidden: true, message },
  };
};

/** A text block as JSON, or undefined for prose. */
const jsonOf = (block: unknown): unknown => {
  if (!isPlainObject(block) || typeof block.text !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(block.text);
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    // Not JSON: prose.
    return undefined;
  }
};

/** A result's content blocks, each with its text parsed once. */
const blocksOf = (result: Record<string, unknown>): Array<{ block: unknown; json: unknown }> =>
  (Array.isArray(result.content) ? result.content : []).map((block) => ({ block, json: jsonOf(block) }));

/** The contacts of one result: the ones named by the caller and the ones any part of the result carries. */
const peopleOfResult = (result: Record<string, unknown>, named: PeopleFound): PeopleFound => {
  const found: PeopleFound = {
    everywhere: { names: [...named.everywhere.names], userIds: [...named.everywhere.userIds] },
    byRecord: new Map(named.byRecord),
    seen: named.seen,
  };
  peopleIn(result.structuredContent, found);
  for (const { json } of blocksOf(result)) peopleIn(json, found);
  return found;
};

/**
 * A MASKED tool's result (`content` + `structuredContent`) without personal
 * data. `named`: the contacts the Gleap API named while the tool ran
 * (personalDataPeople.ts); their names are replaced with those of the contacts
 * the result carries itself. JSON keeps its shape and loses the personal
 * fields; prose is scanned, and belongs to no record, so every contact's name
 * is replaced in it.
 */
export const hidePersonalDataInResult = (result: unknown, named: PeopleFound = nobody()): unknown => {
  if (!isPlainObject(result)) return result;
  const found = peopleOfResult(result, named);
  const everyone = knownPeople(everyoneIn(found));
  const hideInBlock = ({ block, json }: { block: unknown; json: unknown }): unknown => {
    if (!isPlainObject(block)) return block;
    if (block.type !== "text") return { type: "text", text: HIDDEN_FILE };
    if (typeof block.text !== "string") return block;
    if (json === undefined) return { ...block, text: maskKnownPeople(maskPersonalText(block.text), everyone) };
    return { ...block, text: JSON.stringify(hidePersonalFields(json, found), null, block.text.includes("\n") ? 2 : undefined) };
  };
  return {
    ...result,
    ...(Array.isArray(result.content) ? { content: blocksOf(result).map(hideInBlock) } : {}),
    ...("structuredContent" in result ? { structuredContent: hidePersonalFields(result.structuredContent, found) } : {}),
  };
};

/** The customer messages the Gleap API attaches to any answer of a coding session, at the top or under `data`. */
const hideSessionMessages = (value: unknown): unknown => {
  if (!isPlainObject(value)) return value;
  return {
    ...value,
    ...(SESSION_MESSAGES_KEY in value ? { [SESSION_MESSAGES_KEY]: hidePersonalFields(value[SESSION_MESSAGES_KEY]) } : {}),
    ...(isPlainObject(value.data) && SESSION_MESSAGES_KEY in value.data ? { data: hideSessionMessages(value.data) } : {}),
  };
};

const hideSessionMessagesInBlock = (block: unknown): unknown => {
  if (!isPlainObject(block) || typeof block.text !== "string" || !block.text.includes(SESSION_MESSAGES_KEY)) return block;
  try {
    const parsed: unknown = JSON.parse(block.text);
    return { ...block, text: JSON.stringify(hideSessionMessages(parsed), null, block.text.includes("\n") ? 2 : undefined) };
  } catch {
    // Prose that only mentions the key holds no customer message.
    return block;
  }
};

/** An OPEN tool's result: its own content untouched, only a coding session's customer messages scanned. */
export const hideSessionMessagesInResult = (result: unknown): unknown => {
  if (!isPlainObject(result)) return result;
  return {
    ...result,
    ...(Array.isArray(result.content) ? { content: result.content.map(hideSessionMessagesInBlock) } : {}),
    ...("structuredContent" in result ? { structuredContent: hideSessionMessages(result.structuredContent) } : {}),
  };
};

const ticketIdOf = (args: readonly unknown[]): string | null => {
  const [input] = args;
  return isPlainObject(input) && typeof input.ticketId === "string" && input.ticketId.trim() ? input.ticketId.trim() : null;
};

/**
 * A tool on one ticket whose answers did not tell who the ticket is about (a
 * message list carries ids only): one quick read of the ticket does, so
 * "…, Sara." in a reply can be replaced. Skipped once a contact or the ticket
 * itself was seen, also a contact without a name. The read is noted like every
 * API answer; when it fails the result is masked without the name.
 */
const learnTicketContact = async (args: readonly unknown[], answer: unknown): Promise<void> => {
  const ticketId = ticketIdOf(args);
  if (!ticketId || knowsTheContact() || !isPlainObject(answer) || answer.isError === true) return;
  if (peopleIn(answer.structuredContent).seen > 0) return;
  await gleapGetData(`/tickets/${encodeURIComponent(ticketId.replace(/^#/, ""))}`, { quick: true });
};

/**
 * One call of a MASKED tool: its result without personal data, the contacts it
 * is about included. A tool on one ticket is about that ticket's contact in
 * every part of its result; a list keeps each contact to its own record.
 */
const maskedCall = async (run: () => unknown, args: readonly unknown[]): Promise<unknown> => {
  const { value, people } = await collectingPeople(async () => {
    const answer: unknown = await run();
    await learnTicketContact(args, answer);
    return answer;
  });
  return hidePersonalDataInResult(value, ticketIdOf(args) ? peopleEverywhere(everyoneIn(people)) : people);
};

/**
 * Patch `server.registerTool` so every tool registered afterwards follows its
 * class when the connection hides personal data. Call once per server
 * instance, BEFORE the tool registrars.
 */
export const applyPersonalDataMode = (server: McpServer): void => {
  const registerTool: McpServer["registerTool"] = server.registerTool.bind(server);

  // quality-allow params: the SDK's own registerTool signature
  server.registerTool = (name, config, handler) => {
    // A Proxy keeps the handler's own type, which depends on the tool's input schema.
    const guarded = new Proxy(handler, {
      apply: async (target, thisArg, args) => {
        if (!hidesPersonalData()) return Reflect.apply(target, thisArg, args);
        if (isRefusedTool(name)) return refusal(name);
        if (isOpenTool(name)) return hideSessionMessagesInResult(await Reflect.apply(target, thisArg, args));
        return maskedCall(() => Reflect.apply(target, thisArg, args), args);
      },
    });
    return registerTool(name, config, guarded);
  };
};

const isListed = (tool: unknown): boolean =>
  !isPlainObject(tool) || typeof tool.name !== "string" || !isRefusedTool(tool.name);

/**
 * Leaves the refused tools out of tools/list. Call AFTER every tool is
 * registered (the SDK installs the tools/list handler on the first
 * registerTool), and only for a connection that hides personal data.
 */
export const unlistRefusedTools = (server: McpServer): void => {
  // The SDK offers no way to wrap a handler it installed: its private map is the only one.
  const handlers: unknown = server.server["_requestHandlers"];
  if (!(handlers instanceof Map)) return;
  const inner: unknown = handlers.get("tools/list");
  if (typeof inner !== "function") return;
  handlers.set("tools/list", async (request: unknown, extra: unknown) => {
    const listed: unknown = await inner(request, extra);
    if (!isPlainObject(listed) || !Array.isArray(listed.tools)) return listed;
    return { ...listed, tools: listed.tools.filter(isListed) };
  });
};
