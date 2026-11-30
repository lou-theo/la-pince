// Writes `generated/emoji-catalog.json`, the standard emoji the app offers, from emojibase (MIT): for each emoji its section, the Unicode version
// that brought it, and its name and keywords in French and in English, merged so that a search finds it in either language. Run by `pnpm generate`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { emojiCatalogSchema } from '../src/emojiSuggestion.ts';

interface Entry {
  readonly emoji: string;
  readonly label: string;
  readonly tags?: readonly string[];
  readonly group?: number;
  readonly order?: number;
  readonly version: number;
}

interface Messages {
  readonly groups: readonly { readonly key: string; readonly message: string; readonly order: number }[];
}

const require = createRequire(import.meta.url);
const read = (path: string): unknown => JSON.parse(readFileSync(require.resolve(`emojibase-data/${path}`), 'utf8'));
const { version } = read('package.json') as { version: string };

// Skin tones (section 2) are left out with the variants they make: one emoji per person, as in the sections of the picker.
const COMPONENTS = 2;

const french = read('fr/data.json') as Entry[];
const english = new Map((read('en/data.json') as Entry[]).map((entry) => [entry.emoji, entry]));
const words = (entry: Entry) => [entry.label, ...(entry.tags ?? [])];

const emoji = french
  .filter((entry) => entry.group !== undefined && entry.group !== COMPONENTS)
  .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
  .map((entry) => {
    const other = english.get(entry.emoji);
    if (other === undefined) {
      throw new Error(`no English entry for ${entry.emoji}`);
    }
    return { emoji: entry.emoji, section: entry.group, version: entry.version, fr: words(entry), en: words(other) };
  });

const sections = (language: string) => (read(`${language}/messages.json`) as Messages).groups.toSorted((a, b) => a.order - b.order);
const englishSections = sections('en');
const catalog = {
  source: `emojibase-data ${version}`,
  sections: sections('fr').map((section, index) => ({ fr: section.message, en: englishSections[index]?.message ?? section.message })),
  emoji,
};

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'generated', 'emoji-catalog.json');
mkdirSync(dirname(out), { recursive: true });
// Read back by the schema the app reads it with: an emojibase whose shape changed stops `pnpm generate` instead of writing a wrong catalog.
writeFileSync(out, JSON.stringify(emojiCatalogSchema.parse(catalog)));
