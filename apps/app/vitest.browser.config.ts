import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';

import viteConfig from './vite.config.ts';

// The tests that need a real browser (`*.browser.test.ts`): the reader of tickets, its library served from `public/lecteur/` as on an instance,
// in Chromium and WebKit, the engines of Android and iPhone. Run by `pnpm e2e`, in browsers installed beforehand (Playwright's Docker image in CI), rather than by `pnpm verifier`.
const engines = ['chromium', 'webkit'] as const;
const only = process.env.E2E_BROWSER;
if (only !== undefined && !engines.some((engine) => engine === only)) {
  throw new Error(`E2E_BROWSER: chromium or webkit, not ${only}`);
}

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['src/**/*.browser.test.ts'],
      testTimeout: 60_000,
      browser: {
        enabled: true,
        headless: true,
        provider: playwright(),
        // E2E_BROWSER keeps one engine, as for the end to end (tools/e2e/playwright.config.ts).
        instances: engines.filter((engine) => only === undefined || engine === only).map((engine) => ({ browser: engine })),
      },
    },
  }),
);
