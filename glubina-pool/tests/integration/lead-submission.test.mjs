import assert from "node:assert/strict";
import { test } from "node:test";
import { runLeadSubmission } from "../../app/lib/form.ts";

test("does not prepare or send a second lead while the first transport is pending", async () => {
  const form = {};
  let state = "idle";
  let prepared = 0;
  const requests = [];
  const response = Promise.withResolvers();
  const submit = () => runLeadSubmission({
    form, onAttempt() {}, onConversion: assert.fail,
    state,
    prepare: () => {
      prepared++;
      state = "sending";
      const data = new FormData();
      data.set("name", "Тестовая заявка");
      return data;
    },
    transport: (data) => {
      requests.push(data);
      return response.promise;
    },
    onSuccess: () => { state = "success"; },
    onError: assert.fail,
  });

  const first = submit();
  await submit();
  assert.equal(state, "sending");
  assert.equal(prepared, 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].get("name"), "Тестовая заявка");
  response.resolve({ success: true });
  await first;
  assert.equal(state, "success");
  await submit();
  assert.equal(requests.length, 2);
});

test("a rejected validation does not start the transport", async () => {
  await runLeadSubmission({
    form: {}, onAttempt: assert.fail, onConversion: assert.fail,
    state: "idle",
    prepare: () => undefined,
    transport: () => assert.fail("Invalid data reached the transport"),
    onSuccess: assert.fail,
    onError: assert.fail,
  });
});

for (const [scenario, transport, expected] of [
  ["server error", async () => ({ success: false, message: "Тестовый отказ" }), "Тестовый отказ"],
  ["server error without a message", async () => ({ success: false }), "Не удалось отправить заявку."],
  ["network or response error", async () => { throw new Error("synthetic transport error"); },
    "Ошибка соединения. Попробуйте позже или позвоните нам."],
]) {
  test(`handles ${scenario} and allows a later retry`, async () => {
    const form = {};
    let state = "idle";
    const errors = [];
    const submit = (testTransport) => runLeadSubmission({
      form, onAttempt() {}, onConversion: assert.fail,
      state,
      prepare: () => {
        state = "sending";
        return new FormData();
      },
      transport: testTransport,
      onSuccess: () => { state = "success"; },
      onError: (message) => {
        state = "error";
        errors.push(message);
      },
    });

    await submit(transport);
    assert.equal(state, "error");
    assert.deepEqual(errors, [expected]);
    await submit(async () => ({ success: true }));
    assert.equal(state, "success");
    assert.deepEqual(errors, [expected]);
  });
}
