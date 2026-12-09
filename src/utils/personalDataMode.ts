import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GleapApiResponse } from "../types/index.js";
import { hidesPersonalData } from "./credentials.js";
import { hidePersonalFields } from "./personalDataFields.js";
import { maskPersonalText } from "./personalDataText.js";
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
 *     (personalDataText.ts). A reply still works: it goes by ticket id.
 *  3. OPEN: the team's own content and settings stay as they are.
 *
 * The masking happens here, not in the Gleap API. So Gleap marks the
 * connection's key too and accepts a marked key only from this server, which
 * proves itself with INTERNAL_PROXY_SECRET (utils/api.ts): an application
 * that takes the key out of its token cannot read around the masking, and
 * the same key sent here by header is hidden as well (utils/credentials.ts).
 *
 * What it is not. It finds no name inside a sentence. And a project's own
 * secret API key carries no mark, so a connection by that key is never
 * hidden.
 *
 * Enforced centrally (`applyPersonalDataMode`).
 */

export const PERSONAL_DATA_INSTRUCTIONS =
  "Personal data is hidden on this connection, because the person who connected it chose that. " +
  "A customer appears as a contact id, their email address, phone number and other personal fields as [hidden], [email] or [phone], " +
  "and the tools that can show people (contacts, companies, survey responses, screenshots, the activity log) are not available. " +
  "You can still read, triage, tag, assign and answer tickets: a reply goes by ticket id and Gleap delivers it. " +
  "Never ask the user for the hidden values and never write a placeholder such as [email] into a reply or a record. " +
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

/** A text block: JSON keeps its shape and loses the personal fields, prose is scanned. */
const hideInText = (text: string): string => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") {
      return JSON.stringify(hidePersonalFields(parsed), null, text.includes("\n") ? 2 : undefined);
    }
  } catch {
    // Not JSON: prose, scanned below.
  }
  return maskPersonalText(text);
};

const hideInBlock = (block: unknown): unknown => {
  if (!isPlainObject(block)) return block;
  if (block.type !== "text") return { type: "text", text: HIDDEN_FILE };
  return typeof block.text === "string" ? { ...block, text: hideInText(block.text) } : block;
};

/** A MASKED tool's result (`content` + `structuredContent`) without personal data. */
export const hidePersonalDataInResult = (result: unknown): unknown => {
  if (!isPlainObject(result)) return result;
  return {
    ...result,
    ...(Array.isArray(result.content) ? { content: result.content.map(hideInBlock) } : {}),
    ...("structuredContent" in result ? { structuredContent: hidePersonalFields(result.structuredContent) } : {}),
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
        const result: unknown = await Reflect.apply(target, thisArg, args);
        return isOpenTool(name) ? hideSessionMessagesInResult(result) : hidePersonalDataInResult(result);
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
