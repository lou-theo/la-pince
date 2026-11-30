import { groupResponseSchema } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, testGroup } from '../testing/group.ts';

const token = 'demo-token-of-the-emoji-tests-0123456789';
const openAsBruno = (path = '', options: Parameters<typeof openGroup>[2] = {}) => openGroup(token, path, options);

const image = 'AAAAAAAAAAAAAAAAAAAAAA';
const withEmoji = groupResponseSchema.parse({
  ...testGroup,
  photos: true,
  emoji: [
    { id: 'e1', name: 'Tête de Basile', keywords: ['pizzaiolo'], image },
    { id: 'e2', name: 'Vieux bar', keywords: ['pizzeria'], deleted: true, replacement: '🍺' },
  ],
});

const row = () => screen.getByRole('group', { name: 'Emoji de la dépense' });
const pressed = (container: HTMLElement) =>
  within(container)
    .queryAllByRole('button', { pressed: true })
    .map((button) => button.getAttribute('aria-label'));

describe('the emoji of an expense', () => {
  it('greys the emoji the group uses most until the title, then selects the first it suggests, saved with the expense', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense', {
      more: [change({ id: 'op-pizza', date: '2026-11-06', title: 'Pizzas', emoji: '🍕' })],
    });
    expect(pressed(row())).toStrictEqual([]);
    expect(
      within(row())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toStrictEqual(['🍕', '']);

    await user.type(screen.getByLabelText('Quoi'), 'Bière');
    // Named once the catalog is loaded.
    await waitFor(() => {
      expect(pressed(row())).toStrictEqual(['chope']);
    });
    await user.type(screen.getByLabelText('Montant'), '6');
    await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ emoji: '🍺' }]);
  });

  it('selects an emoji that only the catalog knows once it is loaded', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    expect(row().getAttribute('aria-busy')).toBe('true');
    await waitFor(() => {
      expect(row().getAttribute('aria-busy')).toBe('false');
    });
    await user.type(screen.getByLabelText('Quoi'), 'Grenouille');
    await waitFor(() => {
      expect(pressed(row())).toStrictEqual(['grenouille']);
    });
  });

  it('keeps an emoji of the row chosen by a touch, whatever is typed after', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense', {
      more: [change({ id: 'op-pizza', date: '2026-11-06', title: 'Pizzas', emoji: '🍕' })],
    });
    await user.type(screen.getByLabelText('Quoi'), 'Bière');
    await user.click(await within(row()).findByRole('button', { name: 'pizza' }));
    await user.type(screen.getByLabelText('Quoi'), ' et chips');
    expect(pressed(row())).toStrictEqual(['pizza']);
    await user.type(screen.getByLabelText('Montant'), '6');
    await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ emoji: '🍕' }]);
  });

  it('saves no emoji for a title that suggests none, the list showing the default one', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(screen.getByLabelText('Quoi'), 'Qxw');
    await user.type(screen.getByLabelText('Montant'), '6');
    await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).not.toHaveProperty('emoji');
  });

  it('opens on the emoji of the expense modified, kept when its title changes', async () => {
    const { user, posted } = await openAsBruno('/operations/op-pizza/modifier', {
      more: [change({ id: 'op-pizza', date: '2026-11-06', title: 'Pizzas', emoji: { group: 'e1' } })],
      group: withEmoji,
    });
    expect(pressed(row())).toStrictEqual(['Tête de Basile']);
    expect(within(row()).getByRole('button', { name: 'Tête de Basile' }).querySelector('img')?.getAttribute('src')).toBe(
      `/api/groups/${token}/emoji/e1/images/${image}`,
    );
    await user.type(screen.getByLabelText('Quoi'), ' et bières');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ emoji: { group: 'e1' } }]);
  });
});

describe('the picker of emoji', () => {
  it('shows every emoji section after section, what the title suggests first, and chooses one by a touch that closes it', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense', {
      more: [change({ id: 'op-pizza', date: '2026-11-06', title: 'Pizzas', emoji: '🍕' })],
      group: withEmoji,
    });
    await user.type(screen.getByLabelText('Quoi'), 'Pizza');
    await user.click(screen.getByRole('button', { name: "Plus d'emoji" }));
    const sheet = screen.getByRole('dialog', { name: 'Choisir un emoji' });
    await within(sheet).findByRole('region', { name: 'Drapeaux' });
    // The sections of Unicode are there: the list is no longer busy. The form's sheet offers no choice of « no emoji ».
    expect(sheet.querySelector('[aria-busy="true"]')).toBeNull();
    expect(within(sheet).queryByRole('button', { name: /^Aucun/ })).toBeNull();
    const regions = within(sheet)
      .getAllByRole('region')
      .map((region) => region.getAttribute('aria-labelledby'))
      .map((id) => document.getElementById(id ?? '')?.textContent);
    // A deleted emoji of the group is not offered.
    expect(regions).toStrictEqual([
      'Pour « Pizza »',
      'Fréquents',
      'Emoji du groupe',
      'Smileys et émotions',
      'Personnes et corps',
      'Animaux et nature',
      'Nourriture et boissons',
      'Voyages et lieux',
      'Activités',
      'Objets',
      'Symboles',
      'Drapeaux',
    ]);
    expect(pressed(within(sheet).getByRole('region', { name: 'Pour « Pizza »' }))).toStrictEqual(['pizza']);
    expect(within(within(sheet).getByRole('region', { name: 'Emoji du groupe' })).getAllByRole('button').length).toBe(1);
    // The bar under the list: people share the smileys' button.
    const bar = within(sheet).getByRole('navigation', { name: 'Sections' });
    expect(within(bar).getAllByRole('button')).toHaveLength(11);
    await user.click(within(bar).getByRole('button', { name: 'Drapeaux' }));
    expect(within(bar).getByRole('button', { name: 'Drapeaux' }).getAttribute('aria-current')).toBe('true');

    await user.click(within(sheet).getByRole('button', { name: 'grenouille' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(pressed(row())).toStrictEqual(['grenouille']);
    await user.type(screen.getByLabelText('Montant'), '6');
    await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ emoji: '🐸' }]);
  });

  it('searches in French and in English, the emoji of the group apart, and says when nothing is found', async () => {
    const { user } = await openAsBruno('/nouvelle-depense', { group: withEmoji });
    await user.click(screen.getByRole('button', { name: "Plus d'emoji" }));
    const sheet = screen.getByRole('dialog', { name: 'Choisir un emoji' });
    const search = within(sheet).getByRole('searchbox', { name: 'Rechercher un emoji' });
    await user.type(search, 'pizza');
    expect(
      within(sheet)
        .getAllByRole('region')
        .map((region) => region.querySelector('h3')?.textContent),
    ).toStrictEqual(['Emoji du groupe', 'Emoji']);
    expect(within(sheet).queryByRole('navigation')).toBeNull();
    await user.clear(search);
    await user.type(search, 'frog');
    expect(within(sheet).getByRole('button', { name: 'grenouille' })).toBeDefined();
    await user.clear(search);
    await user.type(search, 'xqzw');
    expect(within(sheet).getByText('Aucun emoji pour « xqzw »')).toBeDefined();
    await user.click(within(sheet).getByRole('button', { name: 'Effacer la recherche' }));
    expect(within(sheet).getByRole('navigation', { name: 'Sections' })).toBeDefined();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(pressed(row())).toStrictEqual([]);
  });

  // Enter in the search, which a browser would take as a submit of the expense's form, is tested end to end (tools/e2e/tests/emoji.spec.ts).
  it('shows the sections for a search without a word, which can still be cleared', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    await user.click(screen.getByRole('button', { name: "Plus d'emoji" }));
    const sheet = screen.getByRole('dialog', { name: 'Choisir un emoji' });
    const search = within(sheet).getByRole('searchbox', { name: 'Rechercher un emoji' });
    await user.type(search, '?');
    expect(within(sheet).getByRole('navigation', { name: 'Sections' })).toBeDefined();
    expect(within(sheet).getByRole('button', { name: 'Effacer la recherche' })).toBeDefined();
  });

  it('says when the emoji could not be loaded, and tries again', async () => {
    let down = true;
    const { user } = await openAsBruno('/nouvelle-depense', { down: (url) => down && url.includes('emoji-catalog') });
    await user.click(screen.getByRole('button', { name: "Plus d'emoji" }));
    const sheet = screen.getByRole('dialog', { name: 'Choisir un emoji' });
    expect(await within(sheet).findByText("Les emoji n'ont pas pu être chargés.")).toBeDefined();
    // Nothing more is coming: the row is not busy, a test of the whole app waiting on it would wait for nothing.
    const busy = () => screen.getByRole('group', { name: 'Emoji de la dépense', hidden: true }).getAttribute('aria-busy');
    expect(busy()).toBe('false');
    expect(sheet.querySelector('[aria-busy="true"]')).toBeNull();
    down = false;
    await user.click(within(sheet).getByRole('button', { name: 'Réessayer' }));
    expect(await within(sheet).findByRole('region', { name: 'Drapeaux' })).toBeDefined();
  });

  it('says the emoji could not be loaded during a search too, rather than that nothing was found', async () => {
    let down = true;
    const { user } = await openAsBruno('/nouvelle-depense', { down: (url) => down && url.includes('emoji-catalog') });
    await user.click(screen.getByRole('button', { name: "Plus d'emoji" }));
    const sheet = screen.getByRole('dialog', { name: 'Choisir un emoji' });
    await user.type(within(sheet).getByRole('searchbox'), 'frog');
    expect(await within(sheet).findByText("Les emoji n'ont pas pu être chargés.")).toBeDefined();
    expect(within(sheet).queryByText(/Aucun emoji/)).toBeNull();
    down = false;
    await user.click(within(sheet).getByRole('button', { name: 'Réessayer' }));
    expect(await within(sheet).findByRole('button', { name: /grenouille/i })).toBeDefined();
  });
});
