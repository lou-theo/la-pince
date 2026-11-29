import { join } from 'node:path';

/** Default output folder under the main checkout, which outlives a worktree; a quick pass of a few screens gets its own, so that it keeps the GIFs of the full one. */
export function defaultOutput(mainCheckout: string, branch: string, only: readonly string[] | undefined): string {
  return join(mainCheckout, 'temp/captures', `${branch.replaceAll('/', '-')}${only === undefined ? '' : '-ecrans'}`);
}

/** Keeps the screens named in `wanted`, in their order in `all`; every screen when `wanted` is undefined. Throws on a name that `all` lacks, listing the known ones. */
export function selectScreens<T extends { readonly name: string }>(all: readonly T[], wanted: readonly string[] | undefined): readonly T[] {
  if (wanted === undefined) {
    return all;
  }
  if (wanted.length === 0) {
    throw new Error('no screen named');
  }
  const known = new Set(all.map((screen) => screen.name));
  const unknown = wanted.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new Error(`unknown screen: ${unknown.join(', ')}; known screens: ${[...known].join(', ')}`);
  }
  return all.filter((screen) => wanted.includes(screen.name));
}

/** Reads the `--ecrans` option: names separated by commas, blanks ignored. */
export function parseScreenNames(option: string | undefined): readonly string[] | undefined {
  if (option === undefined) {
    return undefined;
  }
  const names = option
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  if (names.length === 0) {
    throw new Error('--ecrans names no screen');
  }
  return names;
}
