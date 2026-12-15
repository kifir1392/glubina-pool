import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const origin = "https://127.0.0.1:" + (process.env.LAB_INTERNAL ? "8443" : "4443");
const browser = await chromium.launch({
  args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
});
let context;
try {
  context = await browser.newContext({ serviceWorkers: "block" });
  const external = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.fetch({ maxRedirects: 0 }).then(response => route.fulfill({ response }));
    external.push(url.origin);
    return route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.FormData = class extends FormData {
      constructor(form, submitter) {
        super(form, submitter);
        if (!form) window.labFormData = this;
      }
    };
  });

  for (const [path, name] of [["/", "Lab Home"], ["/calculator/", "Lab Calculator"]]) {
    const response = await page.goto(origin + path);
    assert.equal(response.status(), 200);
    const form = page.locator("form.contact-form");
    await form.locator('[name="name"]').fill(name);
    await form.locator('[name="phone"]').fill("8 000 000 00 00");
    await form.locator('[name="consent"]').check();
    // Exercise the anti-spam path without waiting for the minimum form age.
    await form.locator('[name="ts"]').evaluate((input) => { input.value = String(Date.now() - 3000); });
    await form.locator('button[type="submit"]').click();
    await form.locator(".form-status.success").waitFor();
    // Loopback keeps the UI transport stubbed. Forward the actual captured data
    // to the isolated FPM instance and check its real response.
    const result = await page.evaluate(async () => {
      const response = await fetch("/send-form.php", { method: "POST", body: window.labFormData });
      return { status: response.status, body: await response.json() };
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(await page.evaluate(() => typeof window.ym), "undefined");
    console.log(`Browser, form payload and PHP stub passed for ${path}`);
  }
  assert.deepEqual(external, []);
} finally {
  // Drain in-flight fetch+fulfill handlers before close disposes their responses.
  if (context) await context.unrouteAll({ behavior: "wait" });
  await browser.close();
}
