// Runs in the Nginx network namespace with loopback only. No public DNS or upstream.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, X509Certificate } from "node:crypto";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { chromium } from "@playwright/test";

const host = "test.glubina-pool.ru";
const ca = readFileSync("/input/site.crt");
const { files } = JSON.parse(readFileSync("/input/static.json"));
const password = readFileSync(0, "utf8").trim();
const credentials = { username: "preview", password };
const auth = "Basic " + Buffer.from("preview:" + password).toString("base64");
const sample = suffix => "/" + Object.keys(files).find(key => key.endsWith(suffix));

async function check(path, expected, method = "GET", authenticated = true, tls = true) {
  const headers = { Host: host };
  if (authenticated) headers.Authorization = auth;
  const response = await new Promise((resolve, reject) => {
    const req = (tls ? https : http)({
      host: "127.0.0.1", port: tls ? 8443 : 8080, servername: host, ca, path, headers, method,
    }, resolve);
    req.on("error", reject);
    req.setTimeout(5000, () => req.destroy(new Error("timeout")));
    req.end();
  });
  const parts = [];
  for await (const part of response) parts.push(part);
  const body = Buffer.concat(parts);
  assert.equal(response.statusCode, expected, method + " " + path + " status " + response.statusCode);
  assert.match(response.headers["x-robots-tag"] ?? "", /noindex, nofollow/);
  assert.match(response.headers["cache-control"] ?? "", /no-store/);
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.match(response.headers["content-security-policy"] ?? "", /form-action 'none'/);
  if (expected === 401) assert.match(response.headers["www-authenticate"], /^Basic /);
  if (expected === 301) assert.equal(response.headers.location, "https://" + host + path);
  if (method === "HEAD") assert.equal(body.length, 0);
  if (expected === 200 && method === "GET") {
    const name = path.slice(1);
    if (files[name]) {
      assert.equal(createHash("sha256").update(body).digest("hex"), files[name][1], path);
    } else {
      assert.ok(body.includes("Отправка заявок отключена"), path);
    }
  }
}

await check("/calculator/?a=1", 301, "GET", false, false);
for (const path of ["/", sample(".css"), sample(".js"), sample(".woff2"), sample(".jpg")]) {
  await check(path, 401, "GET", false);
  await check(path, 200, "HEAD");
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS", "TRACE"]) {
    await check(path, 405, method);
  }
}
for (const path of ["/send-form.php", "/.htaccess", "/.env", "/static.json", "/job.json",
  "/probe.cgi", "/sample.phtml", "/probe.php.jpg", "/%2eenv", "/probe%2ephp",
  "/private.css", "/logs/leads.log", "/config/telegram.json", "/campaigns.json"]) {
  await check(path, 404);
}
await check("/send-form.php", 405, "POST");
await check("/", 200);
await check("/calculator/", 200);
for (const name of Object.keys(files)) await check("/" + name, 200);
console.log("HTTPS, auth, headers, methods, private paths and verified files:", Object.keys(files).length);

const spki = new X509Certificate(ca).publicKey.export({ type: "spki", format: "der" });
const browser = await chromium.launch({ args: [
  "--host-resolver-rules=MAP " + host + " 127.0.0.1:8443, MAP * ~NOTFOUND",
  "--ignore-certificate-errors-spki-list=" + createHash("sha256").update(spki).digest("base64"),
] });
try {
  const origin = "https://" + host;
  const context = await browser.newContext({ httpCredentials: { ...credentials, origin }, serviceWorkers: "block" });
  const rejected = [];
  await context.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin || !["GET", "HEAD"].includes(req.method()) ||
        ["/send-form.php", "/campaigns.json"].includes(url.pathname)) {
      rejected.push(req.method());
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  for (const path of ["/", "/calculator/"]) {
    await page.goto(origin + path);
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
