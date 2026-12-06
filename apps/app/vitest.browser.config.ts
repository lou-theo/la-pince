import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';

import viteConfig from './vite.config.ts';

// The tests that need a real browser (`*.browser.test.ts`): the reader of tickets, its library served from `public/lecteur/` as on an instance,
// in Chromium and WebKit, the engines of Android and iPhone. Run by `pnpm e2e`, which installs the browsers, rather than by `pnpm verifier`.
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
        instances: [{ browser: 'chromium' }, { browser: 'webkit' }],
      },
    },
  }),
);
