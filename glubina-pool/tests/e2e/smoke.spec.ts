import { expect, test } from "./fixtures";

for (const path of ["/", "/calculator/"]) {
  test(`${path} accepts two synthetic leads without side effects`, async ({ page, baseURL }) => {
    if (!baseURL) throw new Error("The browser test requires a local baseURL");
    const origin = new URL(baseURL).origin;
    const sideEffects: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" || new URL(request.url()).origin !== origin) {
        sideEffects.push(request.url());
      }
    });
    const mountedAt = Date.UTC(2026, 0, 1);
    await page.clock.setFixedTime(mountedAt);
    await page.addInitScript(() => {
      const calls: unknown[][] = [];
      const submissions = { count: 0 };
      const payloads: FormData[] = [];
      window.FormData = class extends FormData {
        constructor(form?: HTMLFormElement, submitter?: HTMLElement | null) {
          super(form, submitter);
          if (!form) payloads.push(this);
        }
      };
      document.addEventListener("formdata", (event) => {
        if (event.target instanceof HTMLFormElement && event.target.matches(".contact-form")) {
          submissions.count++;
        }
      }, true);
      Object.assign(window, {
        ym: (...args: unknown[]) => calls.push(args),
        testMetricCalls: calls,
        testLeadSubmissions: submissions,
        testLeadPayloads: payloads,
      });
    });
    await page.goto(path);
    const form = page.locator("form.contact-form");
    const name = form.locator('input[name="name"]');
    const phone = form.locator('input[name="phone"]');
    const consent = form.locator('input[name="consent"]');
    for (const index of [1, 2]) {
      await name.fill(`Тестовая заявка ${index}`);
      await phone.fill("8 000 000 00 00");
      await consent.check();
      await page.clock.setFixedTime(mountedAt + 5000);
      await form.locator('button[type="submit"]').click();

      await expect(form.locator(".form-status.success")).toBeVisible();
      await expect(name).toHaveValue("");
      await expect(phone).toHaveValue("+7");
      await expect(consent).not.toBeChecked();
    }
    expect(await page.evaluate(() => Reflect.get(window, "testLeadSubmissions").count)).toBe(2);
    const timestamps = await page.evaluate(() =>
      (Reflect.get(window, "testLeadPayloads") as FormData[]).map((payload) => payload.get("ts")),
    );
    expect(timestamps).toEqual([String(mountedAt), String(mountedAt + 2000)]);
    expect(sideEffects).toEqual([]);
    expect(await page.evaluate(() => Reflect.get(window, "testMetricCalls"))).toEqual([]);
  });
}

test("external browser requests are blocked", async ({ page }) => {
  await expect(page.goto("https://example.invalid/")).rejects.toThrow("ERR_BLOCKED_BY_CLIENT");
});
