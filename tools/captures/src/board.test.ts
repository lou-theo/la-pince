import { describe, expect, it } from 'vitest';

import { type Board, boardHtml } from './board.ts';

const board: Board = {
  title: 'Téléphone',
  versions: ['Avant', 'Après'],
  screens: [
    { label: 'Qui je suis', images: [undefined, 'apres/qui-je-suis.png'] },
    { label: 'Accueil', images: ['avant/accueil.png', 'apres/accueil.png'] },
    { label: 'Soldes', images: ['avant/soldes.png', undefined] },
  ],
  imageWidth: 390,
  screensGo: 'down',
};
const image = (name: string, label: string) => `<td><img src="${name}" width="390" alt="${label}"></td>`;

describe('boardHtml', () => {
  it('puts one screen on each row and one version in each column, a screen missing from the last version marked absent', () => {
    const html = boardHtml(board);
    expect(html).toContain('<thead><tr><th></th><th>Avant</th><th>Après</th></tr></thead>');
    expect(html).toContain(`<tr><th scope="row">Accueil</th>${image('avant/accueil.png', 'Accueil')}${image('apres/accueil.png', 'Accueil')}</tr>`);
    expect(html).toContain(`<tr><th scope="row">Soldes</th>${image('avant/soldes.png', 'Soldes')}<td class="absent">absent</td></tr>`);
  });

  it('shows a screen that only the last version has in a table of its own, without the empty column', () => {
    const html = boardHtml(board);
    expect(html).toContain(
      `<h2>Nouveaux écrans</h2>\n<table>\n<thead><tr><th></th><th>Après</th></tr></thead>\n<tbody>\n<tr><th scope="row">Qui je suis</th>${image('apres/qui-je-suis.png', 'Qui je suis')}</tr>`,
    );
    expect(html.match(/<td class="absent">/g)).toHaveLength(1);
  });

  it('turns the board for narrow screenshots: one screen in each column, one version on each row', () => {
    const html = boardHtml({ ...board, screensGo: 'across' });
    expect(html).toContain('<thead><tr><th></th><th>Accueil</th><th>Soldes</th></tr></thead>');
    expect(html).toContain(`<tr><th scope="row">Avant</th>${image('avant/accueil.png', 'Accueil')}${image('avant/soldes.png', 'Soldes')}</tr>`);
    expect(html).toContain(`<tr><th scope="row">Après</th>${image('apres/accueil.png', 'Accueil')}<td class="absent">absent</td></tr>`);
    expect(html).toContain(
      `<thead><tr><th></th><th>Qui je suis</th></tr></thead>\n<tbody>\n<tr><th scope="row">Après</th>${image('apres/qui-je-suis.png', 'Qui je suis')}</tr>`,
    );
  });

  it('has no table of changed screens when every screen is new, and none of new screens without a version before', () => {
    const onlyNew = boardHtml({ ...board, screens: board.screens.slice(0, 1) });
    expect(onlyNew.match(/<table>/g)).toHaveLength(1);
    expect(onlyNew).toContain('<h2>Nouveaux écrans</h2>');
    const single = boardHtml({ ...board, versions: ['Après'], screens: [{ label: 'Accueil', images: ['apres/accueil.png'] }] });
    expect(single).not.toContain('Nouveaux écrans');
  });

  it('keeps a screen absent from every version among the changed ones, marked absent in each', () => {
    const html = boardHtml({ ...board, screens: [{ label: 'Perdu', images: [undefined, undefined] }] });
    expect(html).toContain('<tr><th scope="row">Perdu</th><td class="absent">absent</td><td class="absent">absent</td></tr>');
    expect(html).not.toContain('Nouveaux écrans');
  });

  it('escapes the texts it is given', () => {
    const html = boardHtml({ ...board, title: '<b>', versions: ['"a" & \'b\''], screens: [{ label: 'x<y', images: ['a"b.png'] }] });
    expect(html).toContain('<h1>&lt;b&gt;</h1>');
    expect(html).toContain('<th>&quot;a&quot; &amp; &#39;b&#39;</th>');
    expect(html).toContain('<img src="a&quot;b.png" width="390" alt="x&lt;y">');
  });
});
