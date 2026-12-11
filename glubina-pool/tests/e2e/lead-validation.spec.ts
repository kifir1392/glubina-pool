import { expect, test } from "./fixtures";

for (const path of ["/", "/calculator/"]) {
  test(`${path} requires a name, complete phone and consent`, async ({ page }) => {
    await page.goto(path);
    const form = page.locator("form.contact-form");
    const name = form.locator('input[name="name"]');
    const phone = form.locator('input[name="phone"]');
    const submit = form.locator('button[type="submit"]');

    await submit.click();
    expect(await name.evaluate((input) => input.matches(":invalid"))).toBe(true);

    await name.fill("   ");
    await phone.fill("+7 (000) 000-00-0");
    await submit.click();
    await expect(form.getByText("Укажите имя.")).toBeVisible();
    await expect(form.getByText("Введите номер полностью: +7 и 10 цифр.")).toBeVisible();
    await expect(form.getByText("Отметьте согласие на обработку персональных данных.")).toBeVisible();
    await expect(form.locator(".form-status.success")).toHaveCount(0);

    await name.fill("\u00a0\u3000");
    await phone.fill("+7 (000) 000-00-00");
    await form.locator('input[name="consent"]').check();
    await submit.click();
    await expect(form.getByText("Укажите имя.")).toBeVisible();
    await expect(name).toHaveValue("\u00a0\u3000");
    await expect(form.locator(".form-status.success")).toHaveCount(0);
  });

  test(`${path} preserves inputs when UTF-8 limits are exceeded and accepts the boundary`, async ({ page }) => {
    await page.goto(path);
    const form = page.locator("form.contact-form");
    const name = form.locator('input[name="name"]');
    const phone = form.locator('input[name="phone"]');
    const consent = form.locator('input[name="consent"]');
    const submit = form.locator('button[type="submit"]');
    const message = form.locator('textarea[name="message"]');
    const nameAtLimit = `  ${"Я".repeat(148)}🙂  `;
    const messageAtLimit = `  ${"界".repeat(1998)}\n🙂  `;

    await name.fill(nameAtLimit.trimEnd() + "A");
    await phone.fill("8 000 000 00 00");
    await consent.check();
    if (path === "/") await message.fill(messageAtLimit.trimEnd() + "A");
    await submit.click();

    await expect(form.getByText(/Имя слишком длинное/)).toBeVisible();
    await expect(name).toHaveValue(nameAtLimit.trimEnd() + "A");
    await expect(phone).toHaveValue("+7 (000) 000-00-00");
    await expect(consent).toBeChecked();
    if (path === "/") {
      await expect(form.getByText(/Сообщение слишком длинное/)).toBeVisible();
      await expect(message).toHaveValue(messageAtLimit.trimEnd() + "A");
    }

    await name.fill(nameAtLimit);
    if (path === "/") {
      await submit.click();
      await expect(form.getByText(/Имя слишком длинное/)).toHaveCount(0);
      await expect(form.getByText(/Сообщение слишком длинное/)).toBeVisible();
      await expect(form.locator(".form-status.success")).toHaveCount(0);
      await message.fill(messageAtLimit);
    }
    await submit.click();
    await expect(form.locator(".form-status.success")).toBeVisible();
  });
}
