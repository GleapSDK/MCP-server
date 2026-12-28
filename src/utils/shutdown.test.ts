import assert from "node:assert/strict";
import { createServer, request, type ServerResponse } from "node:http";
import { connect, type AddressInfo } from "node:net";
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

test("a request on a kept connection while the process ends is answered and ends that connection", async () => {
  // Answers at once, inside its own listener, as Express does for a preflight or a 404.
  const server = createServer((_req, res) => {
    res.end("ok");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const socket = connect(port, "127.0.0.1");
  let received = "";
  socket.on("data", (chunk) => (received += chunk));
  await once(socket, "connect");
  let hasExited = false;
  const ended = new Promise<void>((resolve) => {
    const end = finishOpenCalls(server, { exit: () => { hasExited = true; resolve(); } });
    // Half a request keeps the connection busy, so ending the process leaves it open.
    socket.write("GET / HTTP/1.1\r\nhost: x\r\n", () => setTimeout(() => { end(); socket.write("\r\n"); }, 30));
  });
  await once(socket, "close");
  await ended;
  assert.match(received, /200 OK/);
  assert.match(received, /connection: close/i);
  assert.equal(hasExited, true);
});
