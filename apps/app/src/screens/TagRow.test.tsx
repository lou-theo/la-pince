import { DEFAULT_TAG_TYPE, groupResponseSchema, type Operation } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, testGroup, testTaggedGroup } from '../testing/group.ts';

const token = 'demo-token-of-the-tag-row-tests-0123456';
const openAsBruno = (path: string, options: Parameters<typeof openGroup>[2] = {}) => openGroup(token, path, options);

// Two pizzas at the restaurant and a chalet in the mountains: « Pizza » preselects « Restaurant », « Chalet » only suggests « Montagne ».
const history = [
  change({ id: 'op-pizza-1', date: '2026-11-01', title: 'Pizza', tags: { category: 't-restaurant' } }),
  change({ id: 'op-pizza-2', date: '2026-11-02', title: 'Pizza', tags: { category: 't-restaurant' } }),
  change({ id: 'op-chalet', date: '2026-11-03', title: 'Chalet', tags: { place: 't-mountain' } }),
];
const tagged = { group: testTaggedGroup, more: history };

const tagsRow = () => screen.getByRole('group', { name: 'Étiquettes' });
const chip = (name: string) => within(tagsRow()).getByRole('button', { name });

/** Types the title and amount of a new expense, saves it, and gives the tags of the revision sent. */
async function saveExpense(user: Awaited<ReturnType<typeof openAsBruno>>['user'], posted: Awaited<ReturnType<typeof openAsBruno>>['posted']) {
  await user.type(screen.getByLabelText('Montant'), '10');
  await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
  await waitFor(() => {
    expect(posted).toHaveLength(1);
  });
  return tagsOf(posted[0]);
}

/** The tags of a revision sent, none on one without. */
const tagsOf = (operation: Operation | undefined) => (operation !== undefined && 'tags' in operation ? operation.tags : undefined);

describe('the tags of an expense', () => {
  it('has no row in a group without a type', async () => {
    await openAsBruno('/nouvelle-depense', { group: testGroup });
    expect(screen.queryByRole('group', { name: 'Étiquettes' })).toBeNull();
  });

  it('names the types while no tag shows, which opens the sheet as « + » does, a type without a tag saying so', async () => {
    const group = groupResponseSchema.parse({ ...testGroup, tagTypes: [DEFAULT_TAG_TYPE], tags: [] });
    const { user } = await openAsBruno('/nouvelle-depense', { group });
    await user.click(within(tagsRow()).getByRole('button', { name: 'Catégorie' }));
    const sheet = screen.getByRole('dialog', { name: 'Étiquettes' });
    expect(within(sheet).getByRole('region', { name: 'Catégorie une au choix' })).toBeDefined();
    expect(within(sheet).getByText('aucune étiquette')).toBeDefined();
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(within(tagsRow()).getByRole('button', { name: 'Ajouter une étiquette' }));
    expect(screen.getByRole('dialog', { name: 'Étiquettes' })).toBeDefined();
  });

  it('preselects a tag from the title, and saves it', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense', tagged);
    expect(within(tagsRow()).getByRole('button', { name: 'Catégorie, lieu' })).toBeDefined();
    await user.type(screen.getByLabelText('Quoi'), 'Pizza');
    expect(chip("Restaurant, choisie par l'app, toucher pour retirer").getAttribute('aria-pressed')).toBe('true');
    expect(within(tagsRow()).queryByRole('button', { name: 'Catégorie, lieu' })).toBeNull();
    expect(await saveExpense(user, posted)).toStrictEqual({ category: 't-restaurant' });
  });

  it('keeps a preselection taken out offered, and its type free of any, whatever the title becomes', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense', tagged);
    await user.type(screen.getByLabelText('Quoi'), 'Pizza');
    await user.click(chip("Restaurant, choisie par l'app, toucher pour retirer"));
    expect(chip('Restaurant, proposée, toucher pour choisir')).toBeDefined();
    // A title that still preselects it.
    await user.type(screen.getByLabelText('Quoi'), '{Backspace}');
    expect(chip('Restaurant, proposée, toucher pour choisir')).toBeDefined();
    expect(await saveExpense(user, posted)).toBeUndefined();
  });

  it('chooses an offered tag with a touch, and takes it out with another', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense', tagged);
    await user.type(screen.getByLabelText('Quoi'), 'Chalet');
    await user.click(chip('Montagne, proposée, toucher pour choisir'));
    await user.click(chip('Montagne, choisie, toucher pour retirer'));
    await user.click(chip('Montagne, proposée, toucher pour choisir'));
    expect(chip('Montagne, choisie, toucher pour retirer').getAttribute('aria-pressed')).toBe('true');
    expect(await saveExpense(user, posted)).toStrictEqual({ place: 't-mountain' });
  });

  it('in the sheet, puts the tag shown first and the archived aside, and replaces the tag of a type by another', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense', tagged);
    await user.type(screen.getByLabelText('Quoi'), 'Pizza');
    await user.click(within(tagsRow()).getByRole('button', { name: 'Ajouter une étiquette' }));
    const sheet = screen.getByRole('dialog', { name: 'Étiquettes' });
    const category = within(sheet).getByRole('region', { name: 'Catégorie une au choix' });
    // The tag shown first, then the others not archived, the last used first and those never used by name.
    expect(
      within(category)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(["Restaurant, choisie par l'app, toucher pour retirer", 'Courses']);
    await user.click(within(category).getByRole('button', { name: 'Courses' }));
    // The order the sheet opened with stays, the tag replaced offered again, as it was the suggestion.
    expect(
      within(category)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Restaurant, proposée, toucher pour choisir', 'Courses, choisie, toucher pour retirer']);
    const place = within(sheet).getByRole('region', { name: 'Lieu une au choix' });
    expect(
      within(place)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Montagne']);
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    expect(
      within(tagsRow())
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Courses, choisie, toucher pour retirer', 'Ajouter une étiquette']);
    expect(await saveExpense(user, posted)).toStrictEqual({ category: 't-groceries' });
  });

  it('keeps in the sheet an archived tag taken out, to choose it again', async () => {
    const film = change({ id: 'op-film', date: '2026-11-04', title: 'Film', lines: [['m2', 900]], tags: { category: 't-cinema' } });
    const { user, posted } = await openAsBruno('/operations/op-film/modifier', { ...tagged, more: [...history, film] });
    await user.click(within(tagsRow()).getByRole('button', { name: 'Ajouter une étiquette' }));
    const category = within(screen.getByRole('dialog', { name: 'Étiquettes' })).getByRole('region', { name: 'Catégorie une au choix' });
    await user.click(within(category).getByRole('button', { name: 'Cinéma, archivée, choisie, toucher pour retirer' }));
    await user.click(within(category).getByRole('button', { name: 'Cinéma, archivée' }));
    await user.click(within(category).getByRole('button', { name: 'Cinéma, archivée, choisie, toucher pour retirer' }));
    await user.click(screen.getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(tagsOf(posted[0])).toBeUndefined();
  });

  it('weighs the expenses entered from a receipt more for an expense that keeps its captures', async () => {
    // Two markets of the same day, one from a receipt: a tie that the receipt breaks, the most recent tag winning without it.
    const capture = { version: 'a'.repeat(22) };
    const more = [
      change({ id: 'op-market-1', date: '2026-11-01', title: 'Marché', captures: [capture], tags: { category: 't-groceries' } }),
      change({ id: 'op-market-2', date: '2026-11-01', title: 'Marché', tags: { category: 't-restaurant' } }),
    ];
    await openAsBruno('/operations/op-market-3/modifier', {
      group: testTaggedGroup,
      more: [...more, change({ id: 'op-market-3', date: '2026-11-20', title: 'Marché', lines: [['m2', 800]], captures: [capture] })],
    });
    expect(chip('Courses, proposée, toucher pour choisir')).toBeDefined();
  });

  it('on a change, shows its tags chosen, preselects nothing, and saves again a tag of a type deleted since', async () => {
    const pizza = change({
      id: 'op-pizza-3',
      date: '2026-11-04',
      title: 'Pizza',
      lines: [['m2', 1_200]],
      tags: { place: 't-mountain', gone: 't-old' },
    });
    const { user, posted } = await openAsBruno('/operations/op-pizza-3/modifier', { ...tagged, more: [...history, pizza] });
    expect(
      within(tagsRow())
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Restaurant, proposée, toucher pour choisir', 'Montagne, choisie, toucher pour retirer', 'Ajouter une étiquette']);
    await user.type(screen.getByLabelText('Quoi'), ' du soir');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(tagsOf(posted[0])).toStrictEqual({ place: 't-mountain', gone: 't-old' });
  });
});
