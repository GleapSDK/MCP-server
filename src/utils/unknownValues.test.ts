import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { countOf, failed, isRecord } from "./unknownValues.js";

describe("isRecord: a plain object, not a list or nothing", () => {
  test("objects pass; lists, null and plain values do not", () => {
    assert.equal(isRecord({ a: 1 }), true);
    assert.equal(isRecord([]), false);
    assert.equal(isRecord(null), false);
    assert.equal(isRecord("text"), false);
  });
});

describe("countOf: a finite number, or 0", () => {
  test("a number stays; anything else is 0", () => {
    assert.equal(countOf(3), 3);
    assert.equal(countOf("3"), 0);
    assert.equal(countOf(Number.NaN), 0);
    assert.equal(countOf(undefined), 0);
  });
});

describe("failed: an API call that did not work", () => {
  test("an error envelope or an error body fails; a normal answer does not", () => {
    assert.equal(failed({ isError: true, content: [], structuredContent: {} }), true);
    assert.equal(failed({ content: [], structuredContent: { error: true } }), true);
    assert.equal(failed({ content: [], structuredContent: { saved: 1 } }), false);
  });
});
