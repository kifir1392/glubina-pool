import { expect, test } from "./fixtures";

test("recalculates the price as dimensions and equipment change", async ({ page }) => {
  await page.goto("/calculator/");
  const price = page.locator(".calc-price");
  await expect(price).toHaveText("≈ 1 110 000 ₽");

  await page.getByRole("slider", { name: "Длина бассейна, метров" }).press("Home");
  await page.getByRole("slider", { name: "Ширина бассейна, метров" }).press("Home");
  await expect(page.getByText("Зеркало воды: 6 м²")).toBeVisible();
  await expect(price).toHaveText("≈ 690 000 ₽");

  const backwash = page.getByRole("checkbox", { name: /Автоматическая промывка фильтра/ });
  const disinfection = page.getByRole("checkbox", { name: /Автоматическое обеззараживание/ });
  await page.getByRole("checkbox", { name: /Подогрев воды/ }).check();
  await backwash.check();
  await expect(disinfection).toBeChecked();
  await expect(disinfection).toBeDisabled();
  await expect(price).toHaveText("≈ 1 150 000 ₽");
  await expect(page.locator(".calc-promo")).toContainText("выгода 18 925 ₽");

  await backwash.uncheck();
  await expect(disinfection).toBeEnabled();
  await expect(disinfection).toBeChecked();
  await expect(price).toHaveText("≈ 960 000 ₽");
});
