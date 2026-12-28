const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './erp',
  timeout: 60_000,
  retries: 0, // 不自動重試：錯就是錯，不要讓偶發錯誤被蓋掉
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    screenshot: 'only-on-failure',
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
});
