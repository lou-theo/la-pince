// Copies the files of the reader of tickets from node_modules to `public/lecteur/<digest>/`, which Vite serves in development and copies into the
// build as they are, out of `assets/` and of the shell's precache, with the reading of the captures built beside them (`src/ocr/captureReading.ts`);
// writes their digest to `src/ocr/readerDigest.generated.ts`. Run by `pnpm generate`.
// Tesseract.js and its cores: Apache-2.0, licenses copied with them; French data: tessdata (Apache-2.0), packaged by @tesseract.js-data/fra (MIT).
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { build, type Rolldown } from 'vite';

import { READER_CORES, READER_LANGUAGE, READER_LIBRARY, READER_READING, READER_WORKER } from '../src/model/readerFiles.ts';

const require = createRequire(import.meta.url);
const library = (file: string) => join(dirname(require.resolve('tesseract.js/package.json')), file);
const core = (file: string) => join(dirname(require.resolve('tesseract.js-core/package.json')), file);

// Every core is served, a phone keeping only the one its WebAssembly runs: an iPhone before Safari 16.4 has no SIMD.
const sources: Record<string, string> = {
  [READER_LIBRARY]: library(`dist/${READER_LIBRARY}`),
  [READER_WORKER]: library(`dist/${READER_WORKER}`),
  ...Object.fromEntries(Object.values(READER_CORES).map((file) => [file, core(file)])),
  [READER_LANGUAGE]: join(dirname(require.resolve('@tesseract.js-data/fra/package.json')), '4.0.0_best_int', READER_LANGUAGE),
  'LICENSE.md': library('LICENSE.md'),
  'tesseract.min.js.LICENSE.txt': library('dist/tesseract.min.js.LICENSE.txt'),
  'worker.min.js.LICENSE.txt': library('dist/worker.min.js.LICENSE.txt'),
  'tesseract.js-core.LICENSE': core('LICENSE'),
};

const app = join(dirname(fileURLToPath(import.meta.url)), '..');

// The core's schemas are built at load, calls that tree-shaking keeps unless told they are pure: unused by the reading, they would bring zod into
// the module, three times its own size. Every schema of the core is named so, which the check on the built code below holds.
const coreSources = join(app, '..', '..', 'packages', 'core', 'src');
const schemas = readdirSync(coreSources)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .flatMap((file) => [...readFileSync(join(coreSources, file), 'utf8').matchAll(/\bconst (\w+Schema)\b/g)].map((match) => match[1] ?? ''));

// The reading of the captures as one module, in the digest like the library: a phone that kept another version of it asks for the new address.
const built = await build({
  configFile: false,
  root: app,
  logLevel: 'warn',
  publicDir: false,
  // The engine's dates import the texts of the app, which only this plugin resolves; none of them is kept in the module.
  plugins: [paraglideVitePlugin({ project: join(app, 'project.inlang'), outdir: join(app, 'src', 'i18n', 'paraglide'), strategy: ['baseLocale'] })],
  build: {
    write: false,
    // Library mode keeps the whitespace of an ES module: minified by its output, as the app's own scripts are.
    rolldownOptions: { output: { minify: true }, treeshake: { moduleSideEffects: false, manualPureFunctions: ['z', ...schemas] } },
    lib: { entry: join(app, 'src', 'ocr', 'captureReading.ts'), formats: ['es'], fileName: () => READER_READING },
  },
});
const chunks = (Array.isArray(built) ? built : [built]).flatMap((result) =>
  'output' in result ? result.output.filter((file): file is Rolldown.OutputChunk => file.type === 'chunk') : [],
);
if (chunks.length !== 1 || chunks[0] === undefined) {
  throw new Error(`the reading of the captures must build as one module, not ${String(chunks.length)}`);
}
if (chunks[0].code.includes('ZodError')) {
  throw new Error('the reading of the captures brought zod in: a schema the core builds at load is not named `…Schema`');
}
const reading = Buffer.from(chunks[0].code);

const contents = [...Object.entries(sources).map(([name, path]) => [name, readFileSync(path)] as const), [READER_READING, reading] as const];
const hash = createHash('sha256');
for (const [name, bytes] of contents) {
  hash.update(name).update(bytes);
}
const digest = hash.digest('hex').slice(0, 16);

const root = join(app, 'public', 'lecteur');
mkdirSync(root, { recursive: true });
// A former version would be built and deployed with the new one, for nothing.
for (const old of readdirSync(root)) {
  if (old !== digest) {
    rmSync(join(root, old), { recursive: true });
  }
}
const directory = join(root, digest);
mkdirSync(directory, { recursive: true });
for (const [name, bytes] of contents) {
  writeFileSync(join(directory, name), bytes);
}

const generated = join(app, 'src', 'ocr', 'readerDigest.generated.ts');
mkdirSync(dirname(generated), { recursive: true });
writeFileSync(
  generated,
  `// Written by \`scripts/reader-files.ts\` (\`pnpm generate\`): the digest of the reader's files, served under \`/lecteur/<digest>/\`.\nexport const READER_DIGEST = '${digest}';\n`,
);
