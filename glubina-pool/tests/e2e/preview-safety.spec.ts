import { expect, test } from "./fixtures";

test("preview delivers and enforces CSP and rejects a direct POST", async ({ page, request, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "preview", "HTTP contract of the static preview server");
  if (baseURL !== "http://127.0.0.1:4173") throw new Error("Expected the loopback preview server");

  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  const policy = response?.headers()["content-security-policy"]?.split(";").map((entry) => entry.trim());
  expect(policy).toEqual(expect.arrayContaining(["default-src 'self'", "connect-src 'self'", "form-action 'none'"]));

  const directive = await page.evaluate(() => new Promise<string>((resolve) => {
    document.addEventListener("securitypolicyviolation", (event) => {
      if (event.effectiveDirective === "form-action") resolve(event.effectiveDirective);
    });
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/send-form.php";
    document.body.append(form);
    form.submit();
  }));
  expect(directive).toBe("form-action");

  const post = await request.post("/send-form.php", {
    form: { name: "Тестовая заявка" },
    maxRedirects: 0,
  });
  expect(post.status()).toBe(405);
  expect(post.headers().allow).toBe("GET, HEAD");
});
