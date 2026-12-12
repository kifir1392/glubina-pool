import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLeadData, formatCalculatorLead, validateLead } from "../../app/lib/form.ts";
import { calculatePoolCost } from "../../app/lib/calculator.ts";

const phone = "+7 (000) 000-00-00";

test("validates the submitted phone, consent and name", () => {
  for (const invalid of ["", "не номер", "+7 (000) 000-00-0", "+7 (000) 000-00-000", "8 000 000 00 00"]) {
    assert.ok(validateLead(formFields("", { phone: invalid })).phone, JSON.stringify(invalid));
  }
  for (const name of ["", " \t\n", "\u00a0\u3000\ufeff"]) {
    assert.deepEqual(Object.keys(validateLead(formFields("", { name }))), ["name"]);
  }
  assert.deepEqual(Object.keys(validateLead(formFields("", { name: "", phone: "", consent: "" }))), ["name", "phone", "consent"]);
  assert.deepEqual(validateLead(formFields("", { name: " Я " })), {});
});

function formFields(message, overrides = {}) {
  const fields = new FormData();
  for (const [key, value] of Object.entries({
    name: "Тестовая заявка", phone, consent: "1", website: "", ts: "1000", message, ...overrides,
  })) fields.append(key, value);
  return fields;
}

test("validates UTF-8 bytes after PHP trimming and multipart newline normalization", () => {
  const name = "Я".repeat(148) + "🙂";
  const message = "界".repeat(1998) + "\n🙂";
  assert.deepEqual(validateLead(formFields(` \t${message}\n `, { name: `\0 ${name}\v` })), {});
  assert.deepEqual(Object.keys(validateLead(formFields(message + "A", { name: name + "A" }))), ["name", "message"]);
  assert.ok(validateLead(formFields(message + "\u00a0")).message);
  assert.ok(validateLead(formFields("", { name: name + "\u00a0" })).name);
});

test("only consented attribution is added, ignoring form-injected tracking fields", () => {
  const fields = formFields("Пример сообщения", { utm_source: "injected", analytics_consent: "1" });
  const clean = buildLeadData(fields);
  assert.equal(clean.get("message"), "Пример сообщения");
  assert.equal(clean.has("utm_source"), false);
  assert.equal(clean.has("analytics_consent"), false);
  const data = buildLeadData(fields, { utm_source: "yandex" });
  assert.equal(data.get("utm_source"), "yandex");
  assert.equal(data.get("analytics_consent"), "1");
});

test("includes the selected pool configuration and rounded total in the calculator lead", () => {
  const fields = formFields("Прежний текст");
  const message = formatCalculatorLead({
    length: 6, width: 3, area: 18, heat: true, disinfection: true, autoBw: false, totalRounded: 1380000,
  });
  const data = buildLeadData(fields, undefined, message);

  assert.deepEqual(Object.fromEntries(data), {
    name: "Тестовая заявка", phone, consent: "1", website: "", ts: "1000",
    message: "Расчёт с калькулятора: 6×3 м (18 м²), подогрев: да, автоматическое обеззараживание: да, " +
      "автоматическая промывка фильтра: нет. Ориентир под ключ: ≈ 1\u00a0380\u00a0000 ₽ (скидка −20% на монтаж учтена).",
  });
  assert.equal(fields.get("message"), "Прежний текст");
  assert.deepEqual(validateLead(data), {});
});

test("accepts the generated lead text for every calculator configuration", () => {
  for (let length = 3; length <= 12; length += 0.5) {
    for (let width = 2; width <= 4.5; width += 0.5) {
      for (let options = 0; options < 8; options++) {
        const heat = Boolean(options & 1);
        const autoCl = Boolean(options & 2);
        const autoBw = Boolean(options & 4);
        const { area, disinfection, totalRounded } = calculatePoolCost({ length, width, heat, autoCl, autoBw });
        const message = formatCalculatorLead({ length, width, area, heat, disinfection, autoBw, totalRounded });
        assert.deepEqual(validateLead(buildLeadData(formFields(""), undefined, message)), {});
      }
    }
  }
});
