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
  }, { auto: true }],
});
