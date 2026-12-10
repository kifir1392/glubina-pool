import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLeadData, formatCalculatorLead, validateLead } from "../../app/lib/form.ts";

const phone = "+7 (000) 000-00-00";

test("validates the digit count, consent and calculator name", () => {
  for (const invalid of ["", "не номер", "+7 (000) 000-00-0", "+7 (000) 000-00-000"]) {
    assert.ok(validateLead(invalid, true).phone, JSON.stringify(invalid));
  }
  for (const name of ["", " \t\n"]) {
    assert.deepEqual(Object.keys(validateLead(phone, true, name)), ["name"]);
  }
  assert.deepEqual(Object.keys(validateLead("", false, "")), ["name", "phone", "consent"]);
  assert.deepEqual(Object.keys(validateLead(phone, false, "Тест")), ["consent"]);
  assert.deepEqual(validateLead(phone, true, " Я "), {});
  assert.deepEqual(validateLead(phone, true), {});
});

function formFields(message) {
  const fields = new FormData();
  for (const [key, value] of Object.entries({
    name: "Тестовая заявка", phone, consent: "1", website: "", ts: "1000", message,
  })) fields.append(key, value);
  return fields;
}

test("keeps the home form message and adds only recognized attribution fields", () => {
  const fields = formFields("Пример сообщения");
  const data = buildLeadData(fields, "?utm_source=qa&utm_medium=test&utm_campaign=pool&utm_content=&utm_term=a+b&other=ignored",
    "https://source.invalid/");

  assert.deepEqual(Object.fromEntries(data), {
    name: "Тестовая заявка", phone, consent: "1", website: "", ts: "1000", message: "Пример сообщения",
    utm_source: "qa", utm_medium: "test", utm_campaign: "pool", utm_term: "a b", referrer: "https://source.invalid/",
  });
  assert.equal(fields.has("utm_source"), false);
  assert.deepEqual([...buildLeadData(fields, "", "")], [...fields]);
});

test("preserves attribution boundaries and uses the first occurrence of a UTM key", () => {
  const fields = formFields("");
  const source = "s".repeat(200);
  const referrer = "https://source.invalid/".padEnd(500, "r");
  const data = buildLeadData(fields, `?utm_source=${source}x&utm_source=second&utm_content=one`, referrer + "x");
  assert.equal(data.get("utm_source"), source);
  assert.equal(data.get("utm_content"), "one");
  assert.equal(data.get("referrer"), referrer);
});

test("includes the selected pool configuration and rounded total in the calculator lead", () => {
  const fields = formFields("Прежний текст");
  const message = formatCalculatorLead({
    length: 6, width: 3, area: 18, heat: true, disinfection: true, autoBw: false, totalRounded: 1380000,
  });
  const data = buildLeadData(fields, "?utm_source=calculator", "https://source.invalid/", message);

  assert.deepEqual(Object.fromEntries(data), {
    name: "Тестовая заявка", phone, consent: "1", website: "", ts: "1000",
    message: "Расчёт с калькулятора: 6×3 м (18 м²), подогрев: да, автоматическое обеззараживание: да, " +
      "автоматическая промывка фильтра: нет. Ориентир под ключ: ≈ 1\u00a0380\u00a0000 ₽ (скидка −20% на монтаж учтена).",
    utm_source: "calculator", referrer: "https://source.invalid/",
  });
  assert.equal(fields.get("message"), "Прежний текст");
});
