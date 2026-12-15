// Render the derived files at the staging origin. Never forward a request.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const root = process.argv[2];
const { host, files } = JSON.parse(await readFile(join(root, "static.json"), "utf8"));
assert.equal(host, "test.glubina-pool.ru");
const origin = "https://" + host;
const nestedSegments = new Set(Object.keys(files)
  .filter(name => name.endsWith("/__PAGE__.txt"))
  .map(name => name.replace(/__next\..+$/, tail => tail.replaceAll("/", "."))));
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const rejected = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const name = url.pathname.slice(1) + (url.pathname.endsWith("/") ? "index.html" : "");
    if (url.origin !== origin || !["GET", "HEAD"].includes(request.method())) {
      rejected.push("external or unsafe request");
      return route.abort();
    }
    if (!Object.hasOwn(files, name)) {
      // Reproduce a file server's 404 for optional segment prefetch on Windows exports.
      if (!nestedSegments.has(name)) rejected.push("unexpected local request");
      return route.fulfill({ status: 404 });
    }
    if (request.method() === "HEAD") return route.fulfill({ status: 200 });
    return route.fulfill({ path: join(root, "public", name) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  for (const path of ["/", "/calculator/"]) {
    if (path === "/") {
      await page.goto(origin + path + "?utm_source=vk");
    } else {
      await page.locator('a[href="/calculator/"].btn-primary').first().click();
      await page.waitForURL(origin + path);
    }
    await page.waitForFunction(() => !!document.querySelector("[name=ts]")?.value);
    if (path === "/") {
      await page.getByRole("button", { name: "Принять" }).click();
      await page.waitForFunction(() => [...document.images].some(img => img.naturalWidth > 0));
    } else {
      const price = page.locator(".calc-price");
      const before = await price.innerText();
      await page.getByRole("slider").first().press("Home");
      await page.waitForFunction(old => document.querySelector(".calc-price").innerText !== old, before);
    }
    assert.equal(await page.locator('meta[name="robots"][content="noindex,nofollow"]').count(), 1);
    await page.waitForFunction(() => localStorage.getItem("glubina.analytics.v1") === "accepted");
    const facts = await page.evaluate(async () => {
      await document.fonts.ready;
      const form = document.querySelector("form.contact-form");
      const prevented = !form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      return [prevented, getComputedStyle(form, "::before").content.includes("Отправка заявок отключена"),
        !form.querySelector("[name=name]").getClientRects().length,
        [...document.fonts].some(font => font.status === "loaded"), typeof window.ym,
        localStorage.getItem("glubina.first.v1"), localStorage.getItem("glubina.analytics.v1")];
    });
    assert.deepEqual(facts, [true, true, true, true, "undefined", null, "accepted"]);
  }
  const csp = await page.evaluate(() => new Promise(resolve => {
    document.addEventListener("securitypolicyviolation", e => resolve(e.effectiveDirective), { once: true });
    fetch("https://outside.invalid/blocked").catch(() => {});
    setTimeout(() => resolve("missing"), 2000);
  }));
  assert.equal(csp, "connect-src");
  assert.deepEqual(rejected, []);
  assert.deepEqual(errors, []);
  console.log("Chromium: CSS, images, fonts, hydration, calculator, consent and disabled forms OK");
} finally {
  await browser.close();
}
