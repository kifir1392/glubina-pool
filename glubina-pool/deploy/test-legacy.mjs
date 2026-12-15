// Keep both synthetic clients open across switches, preserving their request format.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

process.chdir("/fixture");
const browser = await chromium.launch();
const origin = "http://127.0.0.1:8080";
const legacy = "old";
const modern = "site/releases/new/public";
const key = "12345678-1234-4234-8234-123456789abc";
const read = file => readFileSync(file, "utf8");
const files = dir => readdirSync(dir).sort().map(name => [name, read(dir + "/" + name)]);
const state = () => [files("shared/config"), files("shared/logs")];
const count = () => read("deliveries").trim().split("\n").length;
function switchRoot(target) {
  symlinkSync(target, "next");
  renameSync("next", "current");
}
async function tab(root) {
  const page = await browser.newPage();
  await page.goto(origin);
  assert.equal(await page.title(), root);
  await page.evaluate(id => {
    window.payload = { name: "Synthetic", phone: "+7 (000) 000-00-00", consent: "1",
      ts: String(Date.now() - 3000), ...(id ? { request_id: id, message: "Calculator" } : {}) };
  }, root === modern ? key : null);
  return async (expected = 200, lose = false) => {
    const status = await page.evaluate(async discard => {
      const response = await fetch("/send-form.php", {method:"POST", body:new URLSearchParams(window.payload)});
      if (discard) await response.body.cancel();
      else if (response.ok && !(await response.json()).success) throw Error("Rejected");
      return response.status;
    }, lose);
    assert.equal(status, expected);
  };
}
try {
  const oldTab = await tab(legacy);
  await oldTab();
  assert.equal(count(), 1);
  switchRoot(modern);
  const newTab = await tab(modern);
  await oldTab(); // no UUID, still accepted
  await newTab(200, true);
  const saved = state();
  assert.ok(saved[1].some(([name]) => name.startsWith("receipts-")));
  await newTab();
  assert.equal(count(), 3);
  assert.deepEqual(state(), saved);

  writeFileSync("blocked", "");
  for (const root of [modern, legacy, modern]) {
    switchRoot(root);
    await oldTab(503);
    await newTab(503);
    assert.equal(count(), 3);
    assert.deepEqual(state(), saved);
  }
  unlinkSync("blocked");
  await newTab();
  assert.equal(count(), 3);

  // Negative control: intentionally unguarded rollback in this isolated lab only.
  switchRoot(legacy);
  await newTab();
  await newTab();
  assert.equal(count(), 5);
  assert.equal(read("old/leads/leads.log").match(/mail=ok/g)?.length, 3);
  assert.deepEqual(state(), saved);
  switchRoot(modern);
  await newTab();
  assert.equal(count(), 5);
  assert.deepEqual(state(), saved);
  console.log("Legacy duplicate reproduced, POST gate, retry and private state OK");
} finally {
  await browser.close();
}
