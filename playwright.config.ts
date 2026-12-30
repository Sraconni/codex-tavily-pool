import { defineConfig } from "@playwright/test";

const port = 44194;
export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  outputDir: "build/playwright",
  workers: 1,
  retries: 0,
  timeout: 25_000,
  expect: { timeout: 4_500 },
  reporter: "list",
  use: {
    channel: "chrome",
    headless: true,
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1100, height: 740 },
    colorScheme: "light",
    locale: "zh-CN",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js preview --strictPort --host 127.0.0.1 --port ${port}`,
    port,
    reuseExistingServer: false,
    timeout: 45_000,
  },
});
