import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { assigneeSummary, formDataAsText } from "./ticketFields.js";

describe("formDataAsText", () => {
  test("leaves missing or non-object form data as it is", () => {
    assert.equal(formDataAsText(undefined), null);
    assert.equal(formDataAsText("text"), "text");
    assert.deepEqual(formDataAsText(["a"]), ["a"]);
  });

  test("keeps objects that are not editor documents", () => {
    assert.deepEqual(formDataAsText({ choice: { value: "a" } }), { choice: { value: "a" } });
  });
});

describe("assigneeSummary", () => {
  test("takes the id from _id and leaves out a name the account does not have", () => {
    assert.deepEqual(assigneeSummary({ _id: "u2", email: "x@example.com" }), { id: "u2", name: null, email: "x@example.com" });
  });

  test("uses the first name alone when there is no last name", () => {
    assert.deepEqual(assigneeSummary({ id: "u3", firstName: "Kai" }), { id: "u3", name: "Kai", email: null });
  });

  test("leaves no assignee as it is", () => {
    assert.equal(assigneeSummary(null), null);
  });
});
