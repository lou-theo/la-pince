import { describe, expect, it } from 'vitest';

import { defaultOutput, parseScreenNames, selectScreens } from './select.ts';

const all = [{ name: 'groupe' }, { name: 'soldes' }, { name: 'moi' }];

describe('selectScreens', () => {
  it('keeps every screen when none is named', () => {
    expect(selectScreens(all, undefined)).toBe(all);
  });

  it('keeps the named screens in their board order', () => {
    expect(selectScreens(all, ['moi', 'groupe'])).toStrictEqual([{ name: 'groupe' }, { name: 'moi' }]);
  });

  it('rejects an empty list, which would shoot nothing and pass', () => {
    expect(() => selectScreens(all, [])).toThrow('no screen named');
  });

  it('rejects an unknown name and lists the known ones', () => {
    expect(() => selectScreens(all, ['soldes', 'solde'])).toThrow('unknown screen: solde; known screens: groupe, soldes, moi');
  });
});

describe('parseScreenNames', () => {
  it('reads nothing when the option is absent', () => {
    expect(parseScreenNames(undefined)).toBeUndefined();
  });

  it('splits on commas and ignores blanks', () => {
    expect(parseScreenNames(' soldes, ,moi ')).toStrictEqual(['soldes', 'moi']);
  });

  it('rejects an option that names no screen', () => {
    expect(() => parseScreenNames(' , ')).toThrow('--ecrans names no screen');
  });
});

describe('defaultOutput', () => {
  it('names the folder after the branch for a full pass', () => {
    expect(defaultOutput('/repo', 'feat/soldes', undefined)).toBe('/repo/temp/captures/feat-soldes');
  });

  it('keeps a quick pass apart from the full one', () => {
    expect(defaultOutput('/repo', 'feat/soldes', ['soldes'])).toBe('/repo/temp/captures/feat-soldes-ecrans');
  });
});
