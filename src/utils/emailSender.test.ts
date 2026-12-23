import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { customSenderFields, storedCustomSender } from "./emailSender.js";

const SENDER = { senderName: "Anna", senderEmail: "anna@acme.example" };

describe("customSenderFields", () => {
  test("no sender passed writes no config, whatever is stored", () => {
    assert.deepEqual(customSenderFields(undefined, { customSender: SENDER }), {});
  });

  test("an email stored without a config object gets one with only the sender", () => {
    for (const config of [undefined, null, "text", []]) {
      assert.deepEqual(customSenderFields(SENDER, config), { config: { customSender: SENDER } });
    }
  });

  test("the stored config is not changed in place", () => {
    const config = { customSender: SENDER, push: false };
    assert.deepEqual(customSenderFields(null, config), { config: { push: false } });
    assert.deepEqual(config, { customSender: SENDER, push: false });
  });
});

describe("storedCustomSender", () => {
  test("a sender without an address is none: the email goes out with the default one", () => {
    assert.equal(storedCustomSender({ customSender: { senderName: "Anna", senderEmail: "" } }), null);
    assert.equal(storedCustomSender(undefined), null);
    assert.deepEqual(storedCustomSender({ customSender: SENDER }), SENDER);
  });
});
