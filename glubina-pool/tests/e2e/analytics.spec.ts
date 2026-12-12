import { expect, test } from "./fixtures";

test.skip(({ baseURL }) => baseURL !== "http://127.0.0.1:4173", "Static export only");

// Virtual origin. All GETs read loopback files, POSTs are fulfilled below.
const origin = "https://glubina-pool.ru";
const storageKey = "glubina.first.v1";
test.beforeEach(async ({ page, baseURL }, testInfo) => {
  await page.route(origin + "/**", async route => {
    if (route.request().method() !== "GET") return route.abort();
    const url = baseURL + route.request().url().slice(origin.length);
    await route.fulfill({ response: await route.fetch({ url, maxRedirects: 0 }) });
  });
  if (testInfo.title.startsWith("the loader")) return;
  await page.addInitScript(() => {
    const calls: unknown[][] = [];
    Object.assign(window, { calls, ym: (...args: unknown[]) => calls.push(args) });
  });
});

test("no analytics or attribution before opt-in, revoke clears and stops", async ({ page }) => {
  await page.goto(origin + "/?utm_source=vk");
  await page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("[name=ts]")?.value);
  expect(await page.evaluate(() => Reflect.get(window, "calls"))).toEqual([]);
  expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toBeNull();
  await page.getByRole("button", { name: "Принять" }).click();
  await expect.poll(() => page.evaluate(k => localStorage.getItem(k), storageKey)).toContain("vk");
  await page.getByRole("button", { name: "Настройки cookie" }).click();
  await page.getByRole("button", { name: "Отклонить" }).click();
  await page.locator("form [name=name]").fill("Private");
  expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toBeNull();
  expect(await page.evaluate(() => (Reflect.get(window, "calls") as unknown[][]).map(c => c[1]))).toEqual(["init", "hit", "destruct"]);
});

for (const calc of [false, true]) {
  test(`attribution, isolated goals, retry and parallel submits on ${calc ? "calculator" : "home"}`, async ({ page }) => {
    const ids: string[] = [];
    const posts: string[] = [];
    const gate = Promise.withResolvers<void>();
    await page.route(origin + "/send-form.php", async route => {
      expect(route.request().headers().referer).toBeUndefined();
      const body = route.request().postDataBuffer()!.toString();
      posts.push(body);
      const id = body.match(/name="request_id"\r\n\r\n([^\r]+)/)![1];
      ids.push(id);
      if (ids.length === 1) {
        await gate.promise;
        return route.fulfill({ status: 500, json: { success: false, message: "Private" } });
      }
      // Successful retry, neutral anti-spam, stale response, independent lead.
      const receipt = ids.length === 3 ? undefined : ids.length === 4 ? ids[0] : id;
      await route.fulfill({ json: { success: true, receipt } });
    });
    await page.goto(origin + "/?utm_source=yandex&utm_campaign=construction_krd&utm_content=Private&utm_term=79000000000&mail=test%40example.org#Private",
      { referer: "https://www.google.com/Private?name=Private" });
    await page.getByRole("button", { name: "Принять" }).click();
    const calls = () => page.evaluate(() => Reflect.get(window, "calls") as unknown[][]);
    await expect.poll(async () => (await calls()).length).toBe(2);
    await page.evaluate(() => {
      document.addEventListener("click", event => event.preventDefault(), { once: true });
      document.querySelector<HTMLAnchorElement>('a[href^="tel:"]')!.click();
      document.querySelectorAll<HTMLAnchorElement>(".messenger-row a").forEach(a => {
        a.addEventListener("click", event => event.preventDefault(), { once: true });
        a.click();
      });
    });
    if (calc) {
      await page.locator('a[href="/calculator/"].btn-primary').first().click();
      await expect(page).toHaveURL(origin + "/calculator/");
      const range = page.locator('input[type="range"]').first();
      await range.press("ArrowRight");
      await range.press("ArrowRight");
    }
    const form = page.locator("form.contact-form");
    await expect(form).toHaveClass(/ym-hide-content.*ym-disable-submit/);
    await expect(form.locator("input:not(.ym-disable-keys),textarea:not(.ym-disable-keys)")).toHaveCount(0);
    const submit = form.locator("button[type=submit]");
    for (let i = 0; i < 5; i++) {
      if (i !== 1) {
        await form.locator("[name=name]").fill("Private");
        await form.locator("[name=phone]").fill("8 000 000 00 00");
        if (!calc) await form.locator("textarea").fill("test@example.org");
        await form.locator("[name=consent]").check();
      }
      await submit.click();
      if (!i) {
        await expect(submit).toBeDisabled();
        await form.evaluate((f: HTMLFormElement) => f.requestSubmit());
        gate.resolve();
        await expect(form.locator(".form-status.error")).toBeVisible();
      } else {
        await expect(form.locator("[name=name]")).toHaveValue("");
      }
    }
    expect(ids).toHaveLength(5);
    expect(ids[0]).toBe(ids[1]);
    expect(new Set(ids).size).toBe(4);
    for (const body of posts) {
      expect(body).toContain('name="utm_source"\r\n\r\nyandex');
      expect(body).toContain('name="referrer"\r\n\r\nhttps://google.com/');
      expect(body).toContain('name="landing"\r\n\r\n/\r');
      expect(body).not.toMatch(/utm_content|utm_term/);
    }
    const results = await calls();
    expect(JSON.stringify(results)).not.toMatch(/Private|example|000|utm_content|utm_term|\+7|request_id/);
    const landing = origin + "/?utm_source=yandex&utm_campaign=construction_krd";
    expect(results.filter(c => c[1] === "hit").map(c => c[2])).toEqual(calc ? [landing, origin + "/calculator/"] : [landing]);
    const goals = results.filter(c => c[1] === "reachGoal");
    expect(JSON.stringify(goals)).not.toContain("utm_");
    expect(goals.filter(c => c[2] === "messenger").map(c => c[3])).toEqual([{ channel: "wa" }, { channel: "tg" }, { channel: "max" }]);
    const lead = calc ? "calc_lead" : "lead";
    expect(goals.map(c => c[2])).toEqual(["phone_click", "messenger", "messenger", "messenger",
      ...(calc ? ["calc_start", "calc_complete"] : []),
      "form_start", "form_submit", "form_error", "form_submit", lead,
      "form_start", "form_submit", "form_start", "form_submit", "form_start", "form_submit", lead]);
  });
}

test("no storage and failing counter do not prevent delivery", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("disabled"); } });
    Object.defineProperty(window, "ym", { get: () => () => { throw new Error("blocked"); }, set() {} });
  });
  await page.route(origin + "/send-form.php", async route => {
    const body = route.request().postDataBuffer()!.toString();
    expect(body).not.toMatch(/utm_|referrer|analytics_consent/);
    const receipt = body.match(/name="request_id"\r\n\r\n([^\r]+)/)![1];
    await route.fulfill({ json: { success: true, receipt } });
  });
  await page.goto(origin + "/?utm_source=vk");
  await page.getByRole("button", { name: "Принять" }).click();
  const form = page.locator("form");
  await form.locator("[name=name]").fill("Private");
  await form.locator("[name=phone]").fill("8 000 000 00 00");
  await form.locator("[name=consent]").check();
  await form.locator("button[type=submit]").click();
  await expect(form.locator(".form-status.success")).toBeVisible();
});

for (const width of [390, 1440]) {
  test(`keyboard choice, return and revocation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const outside: string[] = [];
    page.on("request", r => { if (new URL(r.url()).origin !== origin) outside.push(r.url()); });
    const panel = page.locator("main .cookie-notice");
    const settings = page.getByRole("button", { name: "Настройки cookie" });
    const footer = page.locator("footer .cookie-notice");
    const calls = () => page.evaluate(() => (Reflect.get(window, "calls") as unknown[][]).map(c => c[1]));
    const go = async () => {
      await page.goto(origin + "/?utm_source=avito&utm_medium=referral&utm_campaign=service_krd");
      await page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("[name=ts]")?.value);
    };
    await go();
    await expect(panel).toBeInViewport({ ratio: 1 });
    expect(await panel.evaluate(el => {
      const box = el.getBoundingClientRect();
      const buttons = Array.from(el.querySelectorAll("button")).map(b => b.getBoundingClientRect());
      return document.documentElement.scrollWidth <= innerWidth &&
        Math.abs(box.left - (innerWidth - box.right)) < (innerWidth < 640 ? 2 : innerWidth) &&
        buttons[0].width === buttons[1].width && buttons.every(b => b.height >= 44) &&
        [".hero-buttons .btn-primary", ".hero-buttons .btn-secondary", ".float-toggle", ".scroll-hint"].every(selector => {
          const other = document.querySelector(selector)!.getBoundingClientRect();
          return other.bottom <= box.top || other.top >= box.bottom || other.left >= box.right || other.right <= box.left;
        });
    })).toBe(true);
    await expect(panel.locator("a")).toHaveAttribute("href", "/privacy/");
    await panel.locator("a").focus();
    await page.keyboard.press("Tab");
    await expect(panel.getByText("Принять")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel.getByText("Отклонить")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel).toHaveCount(0);
    await go();
    await expect(panel).toHaveCount(0);
    expect(await calls()).toEqual([]);
    expect(outside).toEqual([]);
    await expect(page.locator('script[src*="mc.yandex"],noscript img')).toHaveCount(0);
    await settings.focus();
    await page.keyboard.press("Enter");
    await expect(footer.locator("h2")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(settings).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(footer.getByText("Принять")).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(calls).toEqual(["init", "hit"]);
    await go();
    await expect.poll(calls).toEqual(["init", "hit"]);
    await expect(panel).toHaveCount(0);
    expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toContain("service_krd");
    await settings.click();
    await footer.getByText("Отклонить").click();
    await page.locator('a[href="/calculator/"].btn-primary').first().click();
    await page.locator('input[type="range"]').first().press("ArrowRight");
    expect(await calls()).toEqual(["init", "hit", "destruct"]);
    expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toBeNull();
    await go();
    expect(await calls()).toEqual([]);
    expect(outside).toEqual([]);
  });
}

for (const path of ["/", "/calculator/"]) {
  test(`form works before consent and after decline at ${path}`, async ({ page }) => {
    let count = 0;
    await page.route(origin + "/send-form.php", async route => {
      const body = route.request().postDataBuffer()!.toString();
      expect(body).not.toMatch(/utm_|analytics_consent|referrer|landing/);
      count++;
      await route.fulfill({ json: { success: true, receipt: body.match(/name="request_id"\r\n\r\n([^\r]+)/)![1] } });
    });
    await page.goto(origin + path + "?utm_source=telegram");
    for (const decline of [false, true]) {
      if (decline) await page.getByRole("button", { name: "Отклонить" }).click();
      const form = page.locator("form");
      await form.locator("[name=name]").fill("Private");
      await form.locator("[name=phone]").fill("8 000 000 00 00");
      await form.locator("[name=consent]").check();
      await form.locator("button[type=submit]").click();
      await expect(form.locator("[name=name]")).toHaveValue("");
    }
    expect(count).toBe(2);
    expect(await page.evaluate(() => Reflect.get(window, "calls"))).toEqual([]);
    expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toBeNull();
  });
}

test("revoking while loading the dictionary cancels initialization", async ({ page }) => {
  const wait = Promise.withResolvers<void>();
  await page.route(origin + "/campaigns.json", async route => {
    await wait.promise;
    await route.fulfill({ json: { utm_source: ["vk"] } });
  });
  await page.goto(origin + "/?utm_source=vk");
  const started = page.waitForRequest(origin + "/campaigns.json");
  await page.getByRole("button", { name: "Принять" }).click();
  await started;
  await page.getByText("Настройки cookie").click();
  await page.getByRole("button", { name: "Отклонить" }).click();
  const finished = page.waitForResponse(origin + "/campaigns.json");
  wait.resolve();
  await (await finished).finished();
  await page.locator("form [name=name]").fill("Private");
  expect(await page.evaluate(() => Reflect.get(window, "calls"))).toEqual([]);
  expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toBeNull();
});

test("the loader makes no request before consent and discards queued events on revoke", async ({ page, baseURL }) => {
  // Exercise the real loader with a delayed local script in place of the SDK.
  let loads = 0;
  const gate = Promise.withResolvers<void>();
  await page.route(origin + "/", async route => {
    const response = await route.fetch({ url: baseURL + "/", maxRedirects: 0 });
    const headers = response.headers();
    headers["content-security-policy"] = "default-src 'self'; script-src 'self' 'unsafe-inline' https://mc.yandex.ru; style-src 'self' 'unsafe-inline'; img-src 'self' data:";
    await route.fulfill({ response, headers });
  });
  const tag = "https://mc.yandex.ru/metrika/tag.js";
  await page.route(tag, async route => {
    loads++;
    await gate.promise;
    await route.fulfill({ contentType: "application/javascript", body: "window.received = window.ym.a.length" });
  });
  await page.goto(origin + "/");
  await page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("[name=ts]")?.value);
  expect(loads).toBe(0);
  try {
    await page.getByRole("button", { name: "Принять" }).click();
    await expect.poll(() => loads).toBe(1);
    await page.locator("form [name=name]").fill("Private");
    await page.getByText("Настройки cookie").click();
    await page.getByRole("button", { name: "Отклонить" }).click();
  } finally {
    gate.resolve();
  }
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "received"))).toBe(0);
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector<HTMLInputElement>("[name=ts]")?.value);
  expect(loads).toBe(1);
  expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toBeNull();
});

test("revocation in another tab stops analytics here", async ({ page, context, baseURL }) => {
  await page.goto(origin + "/?utm_source=vk");
  await page.getByRole("button", { name: "Принять" }).click();
  await expect.poll(() => page.evaluate(k => localStorage.getItem(k), storageKey)).toContain("vk");
  const second = await context.newPage();
  await second.route(origin + "/**", async route => {
    if (route.request().method() !== "GET") return route.abort();
    const url = baseURL + route.request().url().slice(origin.length);
    await route.fulfill({ response: await route.fetch({ url, maxRedirects: 0 }) });
  });
  await second.addInitScript(() => { window.ym = () => {}; });
  await second.goto(origin + "/privacy/");
  await second.getByRole("button", { name: "Настройки cookie" }).click();
  await second.locator("footer").getByRole("button", { name: "Отклонить" }).click();
  await expect.poll(() => page.evaluate(() => (Reflect.get(window, "calls") as unknown[][]).at(-1)?.[1])).toBe("destruct");
  await page.locator("form [name=name]").fill("Private");
  expect(await page.evaluate(k => localStorage.getItem(k), storageKey)).toBeNull();
  expect(await page.evaluate(() => Reflect.get(window, "calls"))).toHaveLength(3);
});
