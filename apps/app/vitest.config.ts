import { globSync, readFileSync } from 'node:fs';

import preset from '@la-pince/config/vitest';
import { configDefaults, defineConfig, mergeConfig, type ViteUserConfig } from 'vitest/config';

import viteConfig from './vite.config.ts';

const include = ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'];
// Run in a real browser by `vitest.browser.config.ts`.
const exclude = [...configDefaults.exclude, 'src/**/*.browser.test.ts'];
// Most files share their worker's modules, which spares loading React, Testing Library and happy-dom again for each; a file that replaces a
// module or a global of the browser keeps its own, so that what it replaces never reaches another file.
const replacesShared = /vi\.(mock|doMock|stubGlobal|stubEnv)\(|Object\.defineProperty\(|vi\.spyOn\((navigator|window|document|globalThis)\b/;
const isolated = globSync(include, { cwd: import.meta.dirname, exclude: (path) => path.includes('node_modules') }).filter(
  (path) => !path.endsWith('.browser.test.ts') && replacesShared.test(readFileSync(new URL(path, import.meta.url), 'utf8')),
);

// The app's Vite plugins too: once Vite has run, Paraglide's output on disk points at modules that only its plugin serves.
const config: ViteUserConfig = mergeConfig(
  mergeConfig(viteConfig, preset),
  defineConfig({
    test: {
      environment: 'happy-dom',
      // A global stubbed by a helper of src/testing, which the detection above does not read, is put back after each test all the same.
      unstubGlobals: true,
      unstubEnvs: true,
      setupFiles: ['src/test-setup.ts'],
      coverage: {
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test-setup.ts', 'src/testing/**', 'src/main.tsx', 'src/sw/', 'src/i18n/paraglide/'],
        // Pure functions of the model: fully covered.
        thresholds: { 'src/model/**': { 100: true } },
      },
      projects: [
        // Each project sets its own files: those of the root would be added to them.
        { extends: true, test: { name: 'isolated', include: isolated } },
        { extends: true, test: { name: 'shared', include, exclude: [...exclude, ...isolated], isolate: false } },
      ],
    },
  }),
);

// The preset's files would be added to those of each project.
delete config.test?.include;

export default config;
