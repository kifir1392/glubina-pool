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

    await name.fill(path === "/calculator/" ? "   " : "Тестовая заявка");
    await phone.fill("+7 (000) 000-00-0");
    await submit.click();
    if (path === "/calculator/") {
      await expect(form.getByText("Укажите имя.")).toBeVisible();
    }
    await expect(form.getByText("Введите номер полностью: +7 и 10 цифр.")).toBeVisible();
    await expect(form.getByText("Отметьте согласие на обработку персональных данных.")).toBeVisible();
    await expect(form.locator(".form-status.success")).toHaveCount(0);
  });
}
