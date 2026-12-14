import { defineConfig, devices } from "@playwright/test";

// The theme contract (Astryx plan Task 1): tests/theme/theme-contract.spec.ts reads computed
// styles on /ui-gallery/theme-proof in light and dark against a production build
// (`npm run test:theme` runs `next build` first). It takes no screenshots, so it runs on
// macOS as well as Linux. Chromium only: the checks are about the theme's CSS, not engines.
// "44px at every pointer type" is measured: the size checks (tagged @size) run again in a
// "touch" project, a phone-width touch device (coarse pointer), where Astryx's coarse-pointer
// adaptations apply.
const PORT = Number(process.env.THEME_PORT ?? 3202);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./tests/theme",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  outputDir: "test-results/theme/artifacts",
  use: {
    baseURL,
    actionTimeout: 10_000,
    trace: "retain-on-failure",
    video: "off",
    screenshot: "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "touch",
      grep: /@size/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
  webServer: {
    command: `npm run start -- --hostname 127.0.0.1 --port ${PORT}`,
    // The surface replay gallery draws stored variant 1 surfaces (the ShortlistQueue block's toggles, Task 10 fix
    // round 2, B1); it is off unless asked for.
    env: { ...(process.env as Record<string, string>), SURFACE_REPLAY: "1" },
    url: `${baseURL}/ui-gallery/theme-proof`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
