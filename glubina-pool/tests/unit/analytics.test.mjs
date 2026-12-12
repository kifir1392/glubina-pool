import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { campaignList, safeTags, firstTouch, lifetime } from "../../app/lib/attribution.ts";
import { serializeJsonLd } from "../../app/lib/json-ld.ts";

const data = JSON.parse(readFileSync(new URL("../../public/campaigns.json", import.meta.url), "utf8"));
const codes = campaignList(data);

test("JSON-LD round-trips text without literal script delimiters", () => {
  const value = { title: "</ScRiPt><script>alert(1)</script><!--", nested: ["<", "\\u003c"] };
  const encoded = serializeJsonLd(value);
  assert.ok(!encoded.includes("<"));
  assert.deepEqual(JSON.parse(encoded), value);
});

test("first touch survives internal and external navigation, expires exactly at 30 days", () => {
  const map = new Map();
  const storage = { getItem: k => map.get(k), setItem: (k,v) => map.set(k,v), removeItem: k => map.delete(k) };
  const paths = ["/", "/calculator/"];
  const first = new URL("https://site.invalid/?utm_source=yandex&utm_source=second&utm_medium=cpc&utm_content=ad_02&utm_campaign=construction_krd&utm_term=бассейн+под+ключ&name=Private");
  const next = new URL("https://site.invalid/calculator/?utm_source=vk");
  const expected = { landing: "/", traffic: "tagged", referrer: "https://google.com/", utm_source: "yandex", utm_medium: "cpc", utm_content: "ad_02", utm_campaign: "construction_krd", utm_term: "бассейн под ключ" };
  assert.deepEqual(firstTouch(storage, paths, 0, codes, first, "https://www.google.com/Private?q=Private"), expected);
  assert.deepEqual(firstTouch(storage, paths, lifetime - 1, codes, next, "https://vk.com/"), expected);
  assert.equal(firstTouch(storage, paths, lifetime, codes), undefined);
  assert.equal(map.size, 0);
  assert.deepEqual(firstTouch(storage, paths, lifetime, codes, next, first.href), { landing: "/calculator/", traffic: "tagged", utm_source: "vk" });
});

test("discards private URL values, malformed records and unknown landing paths", () => {
  const storage = { getItem: () => "{", removeItem() {}, setItem(k,v) { assert.equal(v.includes("Private"), false); } };
  const url = new URL("https://site.invalid/?utm_source=Private&utm_term=79000000000&utm_campaign=a%40b.ru&utm_content=Name%20Private&utm_medium=https://example.com");
  assert.deepEqual(firstTouch(storage, ["/"], 1, codes, url, "https://Private.example.com/"), { landing: "/", traffic: "referral" });
  assert.equal(firstTouch(storage, ["/"], 1, codes, new URL("/Private", url)), undefined);
});

test("uses per-field lists and supports adding campaign codes without recompilation", () => {
  const params = new URLSearchParams("utm_campaign=pool_krd&utm_source=ad_02&utm_medium=vk&utm_content=79000000000&utm_term=Иван+Иванов");
  assert.equal(safeTags(params, codes).size, 0);
  const updated = campaignList({ ...data, utm_campaign: [...data.utm_campaign, "pool_krd"] });
  assert.equal(safeTags(params, updated).toString(), "utm_campaign=pool_krd");
  for (const [key, values] of Object.entries(data)) {
    for (const value of values) assert.equal(safeTags(new URLSearchParams({ [key]: value }), codes).get(key), value);
  }
  assert.deepEqual(campaignList({ utm_campaign: ["a".repeat(49)], utm_term: ["а".repeat(81), "user@domain.ru", "79999999999"] }),
    { utm_campaign: [], utm_term: [] });
});
