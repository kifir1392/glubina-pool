import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPhone } from "../../app/lib/form.ts";

test("formatPhone normalizes a synthetic phone number", () => {
  assert.equal(formatPhone("8 000 000 00 00"), "+7 (000) 000-00-00");
  assert.equal(formatPhone(""), "+7");
});
