const { defineConfig, devices } = require('@playwright/test');

// There is no webServer here: each test starts its own mock server (see tests/fixtures.js).
module.exports = defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    locale: 'en-US',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'api', testMatch: 'api.spec.js' },
    // Uses the installed Google Chrome, because Playwright's own Chromium does not support macOS 13.
    { name: 'page', testMatch: 'page.spec.js', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
  ],
});
