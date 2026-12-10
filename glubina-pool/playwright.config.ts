import { defineConfig } from "@playwright/test";

const devURL = "http://127.0.0.1:4311";
const previewURL = "http://127.0.0.1:4173";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  use: {
    browserName: "chromium",
    serviceWorkers: "block",
    launchOptions: {
      args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
    },
  },
  projects: [
    { name: "dev", use: { baseURL: devURL } },
    { name: "preview", use: { baseURL: previewURL } },
  ],
  webServer: [
    {
      command: "npm run dev -- --port 4311",
      url: devURL,
      env: { NEXT_TELEMETRY_DISABLED: "1" },
      reuseExistingServer: false,
    },
    {
      command: "npm run preview",
      url: previewURL,
      reuseExistingServer: false,
    },
  ],
});
