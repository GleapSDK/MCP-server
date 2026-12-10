import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { bulkResultMessage, missingBulkField } from "./bulkTickets.js";

const ticketIds = ["a".repeat(24)];
const row = (over: { tag?: string; changed: number; skipped: number }) => ({ matched: over.changed + over.skipped, ...over });

describe("missingBulkField: the argument a bulk action cannot run without", () => {
  test("tag and untag need tags", () => {
    assert.equal(missingBulkField({ ticketIds, action: "tag" }), "tags");
    assert.equal(missingBulkField({ ticketIds, action: "untag", tags: [] }), "tags");
    assert.equal(missingBulkField({ ticketIds, action: "untag", tags: ["nutrition"] }), null);
  });

  test("assign needs a teammate; close and archive need nothing", () => {
    assert.equal(missingBulkField({ ticketIds, action: "assign" }), "userId");
    assert.equal(missingBulkField({ ticketIds, action: "close" }), null);
    assert.equal(missingBulkField({ ticketIds, action: "archive" }), null);
  });
});

describe("bulkResultMessage: what a bulk call changed, as the model reads it", () => {
  test("untag: one sentence per tag, a skip points at the spelling", () => {
    const message = bulkResultMessage({
      action: "untag",
      results: [row({ tag: "nutrition", changed: 0, skipped: 14 }), row({ tag: "training", changed: 14, skipped: 0 })],
      total: 14,
    });
    assert.equal(
      message,
      'Took "nutrition" off 0 tickets of 14 (14 skipped: did not have this exact tag: check its spelling with find_tickets). Took "training" off 14 tickets of 14.',
    );
  });

  test("tag: counts stay per tag, never summed over the tags", () => {
    const message = bulkResultMessage({
      action: "tag",
      results: [row({ tag: "a", changed: 1, skipped: 0 }), row({ tag: "b", changed: 1, skipped: 0 }), row({ tag: "c", changed: 0, skipped: 1 })],
      total: 1,
    });
    assert.equal(message, 'Tagged 1 ticket of 1 with "a". Tagged 1 ticket of 1 with "b". Tagged 0 tickets of 1 with "c" (1 skipped: already done or not possible on their board).');
  });

  test("another action: one sentence", () => {
    assert.equal(bulkResultMessage({ action: "close", results: [row({ changed: 3, skipped: 2 })], total: 5 }), "Changed 3 tickets of 5 (2 skipped: already done or not possible on their board).");
  });
});
