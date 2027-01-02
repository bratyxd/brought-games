import { playwright } from '@vitest/browser-playwright';
import { createBroughtBrowserTestOptions } from 'brought/testing';
import { defineConfig } from 'vitest/config';

const browserOpts = createBroughtBrowserTestOptions({
  ci: Boolean(process.env.CI),
  providerFactory: playwright,
});

export default defineConfig({
  test: {
    include: ['tests/**/*.browser.test.ts'],
    isolate: browserOpts.isolate,
    browser: {
      ...browserOpts.browser,
      instances: [...browserOpts.browser.instances],
    },
  },
});
