import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";

export const test = base.extend<{ isolatedNetwork: void }>({
  isolatedNetwork: [async ({ context, baseURL }, use) => {
    if (!baseURL) throw new Error("The browser test requires a local baseURL");
    const origin = new URL(baseURL).origin;
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      return route.abort("blockedbyclient");
    });
    await context.routeWebSocket("**/*", (socket) => {
      if (socket.url().replace(/^ws/, "http").startsWith(origin + "/")) {
        socket.connectToServer();
      } else {
        return socket.close();
      }
    });
    await use();
    // Finish in-flight route handlers before the context fixture closes the context.
    // context.close() disposes stored route.fetch() bodies while pages are still open,
    // so a handler still awaiting fetch/fulfill would throw and fail the test.
    for (const page of context.pages()) await page.unrouteAll({ behavior: "wait" });
    await context.unrouteAll({ behavior: "wait" });
  }, { auto: true }],
});
