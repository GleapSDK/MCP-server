import type { Server } from "node:http";

/** App Platform ends a process 120 seconds after SIGTERM at the latest; a tool call takes far less. */
const GRACE_MS = 60_000;

/**
 * A deploy sends SIGTERM once the new process answers. Without this Node exits at once: a reply Operator is sending
 * breaks off, and nobody knows whether the customer has it. Now no new connection is taken, open calls get their
 * answer, and the process ends with the last one.
 */
export const finishOpenCalls = (server: Server, { graceMs = GRACE_MS, exit = process.exit }: { graceMs?: number; exit?: (code: number) => void } = {}): (() => void) => {
  let isEnding = false;
  return () => {
    if (isEnding) return;
    isEnding = true;
    // A client keeps its connection for the next call: that one belongs to the new process. Before the app's own
    // listener, which may have answered already when a later one runs.
    server.prependListener("request", (_req, res) => {
      res.setHeader("connection", "close");
    });
    server.close(() => exit(0));
    server.closeIdleConnections();
    setTimeout(() => exit(0), graceMs).unref();
  };
};
