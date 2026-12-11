import { expect, test } from "./fixtures";

test.skip(({ baseURL }) => baseURL !== "http://127.0.0.1:4173", "Uses the production client from static preview");

for (const path of ["/", "/calculator/"]) {
  for (const success of [true, false]) {
    test(`${path} stays locked during a slow repeat request ending in ${success ? "success" : "error"}`, async ({ page, baseURL }) => {
      if (!baseURL) throw new Error("The browser test requires a local baseURL");
      // Serve the local export under a test origin to exercise the production fetch path.
      // Route only static GETs to preview and fulfill all lead POSTs inside Playwright.
      const origin = "https://lead-test.invalid";
      await page.route(`${origin}/**`, async (route) => {
        const request = route.request();
        if (request.method() !== "GET") return route.abort("blockedbyclient");
        const url = baseURL + request.url().slice(origin.length);
        const response = await route.fetch({ url, maxRedirects: 0 });
        await route.fulfill({ response });
      });

      let requests = 0;
      const { promise: repeatResponse, resolve: replyToRepeat } = Promise.withResolvers<void>();
      const errorMessage = "Тестовая ошибка отправки";
      await page.route(`${origin}/send-form.php`, async (route) => {
        expect(route.request().method()).toBe("POST");
        const attempt = ++requests;
        if (attempt === 2) await repeatResponse;
        await route.fulfill({ json: attempt === 2 && !success
          ? { success: false, message: errorMessage }
          : { success: true } });
      });

      await page.clock.install();
      await page.goto(origin + path);
      const form = page.locator("form.contact-form");
      const submit = form.locator('button[type="submit"]');
      const name = form.locator('input[name="name"]');
      const phone = form.locator('input[name="phone"]');
      const consent = form.locator('input[name="consent"]');
      const successStatus = form.locator(".form-status.success");
      const errorStatus = form.locator(".form-status.error");

      try {
        for (const index of [1, 2]) {
          await name.fill(`Тестовая заявка ${index}`);
          await phone.fill("8 000 000 00 00");
          await consent.check();
          await submit.click();
          if (index === 1) await expect(successStatus).toBeVisible();
        }
        await expect.poll(() => requests).toBe(2);
        await expect(submit).toBeDisabled();
        await page.clock.fastForward(10_000);
        await expect.soft(submit).toBeDisabled({ timeout: 1_000 });

        // requestSubmit also exercises the handler when the button itself is disabled.
        const preparedAnotherLead = await form.evaluate((element: HTMLFormElement) => {
          let prepared = false;
          function markPrepared() { prepared = true; }
          element.addEventListener("formdata", markPrepared);
          element.requestSubmit();
          element.removeEventListener("formdata", markPrepared);
          return prepared;
        });
        expect.soft(preparedAnotherLead).toBe(false);

        replyToRepeat();
        await expect(submit).toBeEnabled();
        if (success) {
          await expect(successStatus).toBeVisible();
          await expect(name).toHaveValue("");
          await expect(phone).toHaveValue("+7");
          await expect(consent).not.toBeChecked();
          await page.clock.fastForward(10_000);
          await expect(successStatus).toHaveCount(0);
        } else {
          await expect(errorStatus).toHaveText(errorMessage);
          await expect(name).toHaveValue("Тестовая заявка 2");
          await expect(consent).toBeChecked();
        }
        expect(requests).toBe(2);
      } finally {
        replyToRepeat();
      }
    });
  }
}
