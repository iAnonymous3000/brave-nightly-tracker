import { defineConfig, devices } from "@playwright/test";

const testDist = process.env.PLAYWRIGHT_DIST === "1";
const baseURL = testDist ? "http://localhost:4173/" : "http://localhost:5173/";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  webServer: {
    command: testDist ? "npm run preview -- --strictPort" : "npm run dev -- --strictPort",
    url: baseURL,
    reuseExistingServer: !testDist && !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: "iphone-13",
      testMatch: /mobile-.*\.spec\.js/,
      use: {
        ...devices["iPhone 13"],
        browserName: "chromium",
      },
    },
    {
      name: "narrow-mobile",
      testMatch: /mobile-.*\.spec\.js/,
      use: {
        browserName: "chromium",
        viewport: { width: 320, height: 568 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
    {
      name: "desktop",
      testMatch: /desktop-.*\.spec\.js/,
      use: {
        browserName: "chromium",
        viewport: { width: 1280, height: 900 },
      },
    },
  ],
});
