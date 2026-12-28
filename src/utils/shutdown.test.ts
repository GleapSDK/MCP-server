import assert from "node:assert/strict";
import { createServer, request, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { test } from "node:test";
import { finishOpenCalls } from "./shutdown.js";

test("a call that is open when a deploy ends the process still gets its answer, and then the process ends", async () => {
  let answer: ServerResponse | null = null;
  const server = createServer((_req, res) => {
    answer = res;
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const exits: number[] = [];
  const ended = new Promise<void>((resolve) => {
    const end = finishOpenCalls(server, { exit: (code) => { exits.push(code); resolve(); } });
    const call = request({ port, host: "127.0.0.1" });
    call.on("response", (res) => {
      assert.equal(res.statusCode, 200);
      res.resume();
    });
    call.end();
    server.once("request", () => {
      end();
      end();
      assert.deepEqual(exits, [], "not while a call is open");
      setTimeout(() => answer?.end("sent"), 50);
    });
  });
  await ended;
  assert.deepEqual(exits, [0]);
  await assert.rejects(once(request({ port, host: "127.0.0.1" }).end(), "response"), "no new call is taken");
});

test("a call that never ends does not keep the old process alive", async () => {
  const server = createServer(() => {});
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const call = request({ port, host: "127.0.0.1" });
  call.on("error", () => {});
  call.end();
  await once(server, "request");
  await new Promise<void>((resolve) => finishOpenCalls(server, { graceMs: 30, exit: () => resolve() })());
  server.closeAllConnections();
});
