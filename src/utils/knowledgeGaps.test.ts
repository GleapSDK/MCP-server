// What get_knowledge_gaps keeps of the Knowledge Overview's suggestions, on bodies the tool test does not send.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { overviewSuggestionsOf, suggestionsUnavailableOf } from "./knowledgeGaps.js";

describe("overviewSuggestionsOf", () => {
  test("a suggestion with only an id -> empty texts, a gain of 0, no tickets", () => {
    assert.deepEqual(overviewSuggestionsOf({ items: [{ id: "s1" }] }).suggestions, [
      { id: "s1", kind: null, title: "", reason: "", topic: null, effect: { type: "gain", conversationsPerWeek: 0 }, ticketIds: [] },
    ]);
  });

  test("no open count -> the number of suggestions", () => {
    assert.equal(overviewSuggestionsOf({ items: [{ id: "s1" }, { id: "s2" }] }).suggestionsOpen, 2);
  });

  test("entries that are no suggestions are left out", () => {
    const { suggestions } = overviewSuggestionsOf({ items: [null, "text", [1], { id: "s1" }] });
    assert.deepEqual(suggestions.map((row) => row.id), ["s1"]);
  });

  test("an app to connect keeps its key", () => {
    const [row] = overviewSuggestionsOf({ items: [{ id: "s1", kind: "connect_app", connectorKey: "shopify" }] }).suggestions;
    assert.equal(row.connectorKey, "shopify");
  });

  test("a conflict with one side -> none", () => {
    const [row] = overviewSuggestionsOf({ items: [{ id: "s1", conflict: { a: { type: "article", title: "A", excerpt: "x" } } }] }).suggestions;
    assert.equal("conflict" in row, false);
  });

  test("long texts are cut, line breaks become spaces", () => {
    const [row] = overviewSuggestionsOf({ items: [{ id: "s1", title: `Line one\nline two ${"x".repeat(300)}`, reason: "y".repeat(900) }] }).suggestions;
    assert.equal(`${row.title}`.startsWith("Line one line two"), true);
    assert.equal(`${row.title}`.length, 200);
    assert.equal(`${row.reason}`.length, 400);
  });

  test("ticket ids that are no text are left out", () => {
    const [row] = overviewSuggestionsOf({ items: [{ id: "s1", evidenceTicketIds: ["t1", 7, null, "t2"] }] }).suggestions;
    assert.deepEqual(row.ticketIds, ["t1", "t2"]);
  });

  test("no body -> nothing", () => {
    assert.deepEqual(overviewSuggestionsOf(null), { suggestions: [], suggestionsOpen: 0 });
  });
});

describe("overviewSuggestionsOf passes on only text from Gleap", () => {
  test("an id, kind or conflict side type that is not a string reads as null", () => {
    const whole = { _id: "s1", secret: "a whole document" };
    const side = { type: whole, title: "A", excerpt: "x" };
    const [row] = overviewSuggestionsOf({ items: [{ id: whole, kind: ["connect_app"], conflict: { a: side, b: side } }] }).suggestions;
    assert.equal(row.id, null);
    assert.equal(row.kind, null);
    const conflict = Object(row.conflict);
    assert.equal(conflict.a?.type, null);
    assert.equal(conflict.b?.type, null);
  });
});

describe("suggestionsUnavailableOf", () => {
  test("403 names the missing right", () => {
    assert.match(suggestionsUnavailableOf(403), /may not manage/);
  });

  test("another status does not blame the caller", () => {
    assert.doesNotMatch(suggestionsUnavailableOf(404), /may not/);
  });
});
