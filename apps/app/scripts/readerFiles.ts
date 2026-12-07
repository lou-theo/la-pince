// Copies the files of the reader of tickets from node_modules to `public/lecteur/<digest>/`, which Vite serves in development and copies into the
// build as they are, out of `assets/` and of the shell's precache, with the reading of the captures built beside them (`src/ocr/captureReading.ts`)
// under a name of its own digest; writes both to `src/ocr/readerDigest.generated.ts`. Run by `pnpm generate`, and by the app's Vite config.
// Tesseract.js and its cores: Apache-2.0, licenses copied with them; French data: tessdata (Apache-2.0), packaged by @tesseract.js-data/fra (MIT).
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { build, type Plugin, type Rolldown } from 'vite';

import { READER_CORES, READER_LANGUAGE, READER_LIBRARY, READER_WORKER, readingFile } from '../src/model/readerFiles.ts';
import { oneAtATime } from './oneAtATime.ts';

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
const coreSources = join(app, '..', '..', 'packages', 'core', 'src');
const generated = join(app, 'src', 'ocr', 'readerDigest.generated.ts');

/** The reading of the captures as one module, with only what it calls of the core. */
async function buildReading(): Promise<Buffer> {
  // Tree-shaking keeps a module's top-level calls unless told they are pure, and treats every module of the graph, the core's and the app's, as
  // free of side effects at load: the reading has none it needs. The core's schemas are such calls, built at load: unused by the reading, they
  // would bring zod into the module, 45 KB compressed instead of 8. Every schema of the core is named so, which the check on the built code holds.
  const schemas = readdirSync(coreSources)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .flatMap((file) => [...readFileSync(join(coreSources, file), 'utf8').matchAll(/\bconst (\w+Schema)\b/g)].map((match) => match[1] ?? ''));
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
      lib: { entry: join(app, 'src', 'ocr', 'captureReading.ts'), formats: ['es'], fileName: () => 'lecture.js' },
    },
  });
  const chunks = (Array.isArray(built) ? built : [built]).flatMap((result) =>
    'output' in result ? result.output.filter((file): file is Rolldown.OutputChunk => file.type === 'chunk') : [],
  );
  if (chunks.length !== 1 || chunks[0] === undefined) {
    throw new Error(`the reading of the captures must build as one module, not ${String(chunks.length)}`);
  }
  // The name of zod's error class survives the minification: the sign that zod is in.
  if (chunks[0].code.includes('ZodError')) {
    throw new Error('the reading of the captures brought zod in: a schema the core builds at load is not named `…Schema`');
  }
  return Buffer.from(chunks[0].code);
}

const digestOf = (contents: readonly (readonly [string, Buffer])[]) => {
  const hash = createHash('sha256');
  for (const [name, bytes] of contents) {
    hash.update(name).update(bytes);
  }
  return hash.digest('hex').slice(0, 16);
};

/**
 * Writes the reader's files and their digest. The library, its worker, cores and data have the digest of the directory; the reading of the
 * captures, which changes with the app's code, a digest of its own in its name, so that a new reading does not download the 2 MB of the others
 * again.
 */
export async function writeReaderFiles(): Promise<void> {
  const contents = Object.entries(sources).map(([name, path]) => [name, readFileSync(path)] as const);
  const digest = digestOf(contents);
  const reading = await buildReading();
  const readingName = readingFile(digestOf([['reading', reading]]));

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
  for (const old of readdirSync(directory)) {
    if (!(old in sources) && old !== readingName) {
      rmSync(join(directory, old));
    }
  }
  for (const [name, bytes] of [...contents, [readingName, reading] as const]) {
    writeUnchanged(join(directory, name), bytes);
  }

  const text =
    "// Written by `scripts/readerFiles.ts` (`pnpm generate`, the app's Vite config): the digest of the reader's files, served under\n" +
    '// `/lecteur/<digest>/`, and the name of the reading of the captures among them.\n' +
    `export const READER_DIGEST = '${digest}';\nexport const READER_READING = '${readingName}';\n`;
  mkdirSync(dirname(generated), { recursive: true });
  writeUnchanged(generated, Buffer.from(text));
}

// An unchanged file is not written again: the dev server would reload the page for nothing, and a page downloading a core would read it cut.
function writeUnchanged(path: string, bytes: Buffer): void {
  let previous: Buffer | undefined;
  try {
    previous = readFileSync(path);
  } catch {
    // Not written yet.
  }
  if (previous?.equals(bytes) !== true) {
    writeFileSync(path, bytes);
  }
}

/**
 * Keeps the reading of the captures in step with its code wherever Vite runs the app: built with the config of a build or a dev server (the build
 * of the end-to-end tests, the captures' dev server), before Vite lists the files of `public/`, which a dev server serves only once listed; then
 * again in development when the code it is built from changes. A build that fails stops Vite from starting. Not under Vitest, whose tests replace
 * the reader.
 */
export function readerFilesPlugin(): Plugin {
  const write = oneAtATime(writeReaderFiles);
  // What the module is built from: the app's code, but not the files this plugin writes, nor the texts Paraglide compiles for it, which would start
  // it again.
  const source = (file: string) =>
    (file.startsWith(join(app, 'src') + sep) || file.startsWith(coreSources + sep)) &&
    file !== generated &&
    !file.startsWith(join(app, 'src', 'i18n') + sep) &&
    !/\.test\.tsx?$/.test(file);
  return {
    name: 'la-pince-reader-files',
    async config() {
      if (process.env.VITEST === undefined) {
        await write();
      }
    },
    configureServer(server) {
      if (process.env.VITEST !== undefined) {
        return;
      }
      // Vite adds `?import` to a dynamic import it cannot follow, and then refuses a file of `public/`: the reader is served as it is, as on an
      // instance.
      server.middlewares.use((request, _response, next) => {
        if (request.url?.startsWith('/lecteur/') === true) {
          request.url = request.url.replace(/\?.*$/, '');
        }
        next();
      });
      server.watcher.add(coreSources);
      server.watcher.on('change', (file) => {
        if (source(file)) {
          write().catch((error: unknown) => {
            server.config.logger.error(`reader files: ${String(error)}`);
          });
        }
      });
    },
  };
}
