import preset from '@la-pince/config/vitest';
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';

import viteConfig from './vite.config.ts';

// The app's Vite plugins too: once Vite has run, Paraglide's output on disk points at modules that only its plugin serves.
export default mergeConfig(
  mergeConfig(viteConfig, preset),
  defineConfig({
    test: {
      include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
      // Run in a real browser by `vitest.browser.config.ts`.
      exclude: [...configDefaults.exclude, 'src/**/*.browser.test.ts'],
      environment: 'happy-dom',
      setupFiles: ['src/test-setup.ts'],
      coverage: {
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test-setup.ts', 'src/testing/**', 'src/main.tsx', 'src/sw/', 'src/i18n/paraglide/'],
        // Pure functions of the model: fully covered.
        thresholds: { 'src/model/**': { 100: true } },
      },
    },
  }),
);
