import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { settleWithin } from "./settleWithin.js";

describe("settleWithin: an optional read does not hold up the answer", () => {
  test("a read that answers in time gives its value", async () => {
    assert.equal(await settleWithin({ promise: Promise.resolve("read"), ms: 50, fallback: "late" }), "read");
  });

  test("a read that takes longer gives the fallback after the wait", async () => {
    const never = new Promise<string>(() => {});
    const startedAt = Date.now();
    assert.equal(await settleWithin({ promise: never, ms: 20, fallback: "late" }), "late");
    assert.ok(Date.now() - startedAt < 1_000);
  });
});
