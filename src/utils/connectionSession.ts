import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import type express from "express";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { getCreds } from "./credentials.js";

/**
 * The coding session an MCP connection named in an earlier tool call.
 *
 * A client sends `x-gleap-session-id` from `.gleap/session.json`, but it reads
 * that file only when it opens the connection, and in a session's first run
 * the agent writes it later. So once a call on a connection names its session
 * (utils/agentSession.ts), the connection's later calls run for it as if the
 * header were there.
 *
 * The server stays stateless: it only gives each connection an id on
 * `initialize` (`Mcp-Session-Id`, which clients send back on every request)
 * and keeps one session id per connection in memory. An entry is keyed by the
 * connection AND the credentials of the call (project, key, customer scope):
 * a client can send any connection id, so an id alone never selects a
 * session. A header always wins over it (agentSession.ts). Another process or
 * a restart misses it, and the connection works as before: header only.
 */

const MCP_SESSION_HEADER = "mcp-session-id";
const CONNECTION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CONNECTIONS = 10_000;
const IDLE_MS = 12 * 60 * 60 * 1000;

type Remembered = { sessionId: string; usedAt: number };

const connections = new AsyncLocalStorage<string>();
const remembered = new Map<string, Remembered>();

/** This request's connection: the id the client sends back, or a new one on `initialize`, set on the response. */
export const mcpConnectionOf = (req: express.Request, res: express.Response): string | undefined => {
  const sent = req.header(MCP_SESSION_HEADER)?.trim() ?? "";
  if (CONNECTION_ID_RE.test(sent)) return sent;
  const messages: unknown[] = Array.isArray(req.body) ? req.body : [req.body];
  if (!messages.some((message) => isInitializeRequest(message))) return undefined;
  const id = randomUUID();
  res.setHeader(MCP_SESSION_HEADER, id);
  return id;
};

/** Runs `fn` as a request of `connection` (none: nothing is remembered or looked up). */
export const runOnConnection = <T>(connection: string | undefined, fn: () => Promise<T>): Promise<T> =>
  connection ? connections.run(connection, fn) : fn();

/** The entry of this connection under the current call's credentials. */
const keyOfCall = (): string | undefined => {
  const connection = connections.getStore();
  const creds = getCreds();
  if (!connection || !creds) return undefined;
  const identity = [connection, creds.projectId, creds.apiKey, creds.sessionScope ?? ""];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
};

const keep = (key: string, entry: Remembered): void => {
  // Re-inserted, so the Map's first key is always the one used longest ago.
  remembered.delete(key);
  remembered.set(key, entry);
  for (const oldest of remembered.keys()) {
    if (remembered.size <= MAX_CONNECTIONS) break;
    remembered.delete(oldest);
  }
};

/** The session this connection named under the same credentials, if any. */
export const rememberedSessionId = (): string | undefined => {
  const key = keyOfCall();
  const entry = key ? remembered.get(key) : undefined;
  if (!key || !entry) return undefined;
  const now = Date.now();
  if (now - entry.usedAt > IDLE_MS) {
    remembered.delete(key);
    return undefined;
  }
  keep(key, { ...entry, usedAt: now });
  return entry.sessionId;
};

/** Remembers the session the current call named, for this connection and these credentials. */
export const rememberSessionId = (sessionId: string): void => {
  const key = keyOfCall();
  if (key) keep(key, { sessionId, usedAt: Date.now() });
};

/** Forgets `sessionId` for this connection (Gleap stopped it). */
export const forgetSessionId = (sessionId: string): void => {
  const key = keyOfCall();
  if (key && remembered.get(key)?.sessionId === sessionId) remembered.delete(key);
};
