import type { Operation } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

const token = 'demo-token-of-the-question-tests-0123456789';
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const button = (name: string) => screen.getByRole('button', { name });
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');
const entryOf = (operation: Operation | undefined) => (operation !== undefined && 'entry' in operation ? operation.entry : undefined);
/** The title, text and buttons of the question, spaces as read. */
const asked = () => {
  const dialog = screen.getByRole('dialog');
  return {
    title: spokenText(within(dialog).getByRole('heading')).replace(/\s+/g, ' '),
    text: spokenText(dialog.querySelector('p') ?? dialog).replace(/\s+/g, ' '),
    buttons: within(dialog)
      .getAllByRole('button')
      .map((one) => one.textContent),
  };
};

type User = Awaited<ReturnType<typeof openGroup>>['user'];
/** A new expense of 60,00 € for the three, on the split's step. */
async function splitOfSixty(options: Parameters<typeof openGroup>[2] = {}) {
  const opened = await openGroup(token, '/nouvelle-depense', options);
  await opened.user.type(field('Quoi'), 'Bar');
  await opened.user.type(field('Montant'), '60');
  await opened.user.click(button('Tous'));
  await opened.user.click(button('Préciser la répartition'));
  return opened;
}
async function addItem(user: User, amount: string, ...members: string[]) {
  await user.click(button('Montant à part ou remise'));
  const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
  await user.type(sheet.getByLabelText('Montant'), amount);
  for (const name of members) {
    await user.click(sheet.getByRole('button', { name }));
  }
  await user.click(sheet.getByRole('button', { name: 'OK' }));
}
async function addDiscount(user: User, amount: string) {
  await user.click(button('Montant à part ou remise'));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remise' }));
  const sheet = within(screen.getByRole('dialog', { name: 'Remise' }));
  await user.type(sheet.getByLabelText('Montant'), amount);
  await user.click(sheet.getByRole('button', { name: 'Personne' }));
  await user.click(sheet.getByRole('button', { name: 'OK' }));
}
const posting = (posted: readonly Operation[], count = 1) =>
  waitFor(() => {
    expect(posted).toHaveLength(count);
  });

describe('adding an expense that leaves something to nobody', () => {
  it('asks of the members without an amount, and leaves them to complete it only once told so', async () => {
    const { user, posted } = await splitOfSixty();
    await user.type(field('Montant de Bruno (moi)'), '14,90');
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: "2 personnes n'ont pas de montant",
      text: 'Il reste 45,10 € pour Alice et Chloé.',
      buttons: ['Partager à parts égales', 'Les laisser compléter'],
    });
    // Escape: nothing saved, what was typed as it was, no field in red.
    fireEvent.keyDown(button('Les laisser compléter'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field('Montant de Bruno (moi)').value).toBe('14,90');
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(posted).toStrictEqual([]);

    await user.click(button('Ajouter'));
    await user.click(button('Les laisser compléter'));
    await posting(posted);
    expect(entryOf(posted[0])).toStrictEqual({
      version: 3,
      kind: 'expense',
      payer: 'm2',
      total: 6_000,
      participants: expect.arrayContaining(['m1', 'm2', 'm3']) as string[],
      lines: [{ member: 'm2', amount: 1_490 }],
    });
    expect(posted[0]).not.toHaveProperty('basedOn');
    expect(await screen.findByRole('link', { name: 'Compléter' })).toBeDefined();
  });

  it('gives the rest to the only one without an amount in one touch, the entry as it was written before', async () => {
    const { user, posted } = await splitOfSixty();
    await user.type(field('Montant de Bruno (moi)'), '14,90');
    await user.type(field('Montant de Alice'), '20');
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: "Chloé n'a pas de montant",
      text: 'Il reste 25,10 € pour Chloé.',
      buttons: ['Donner à Chloé', 'Enregistrer à compléter'],
    });
    await user.click(button('Donner à Chloé'));
    await posting(posted);
    expect(entryOf(posted[0])).toMatchObject({ version: 1, total: 6_000, lines: expect.arrayContaining([{ member: 'm3', weight: 1 }]) as object[] });
  });

  it('asks of a split opened and left as it was, not when added in equal shares from the first step', async () => {
    const { user, posted } = await splitOfSixty();
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: "3 personnes n'ont pas de montant",
      text: 'Il reste 60,00 € pour Alice, Chloé et moi.',
      buttons: ['Partager à parts égales', 'Enregistrer à compléter'],
    });
    // Back to the first step with the question open: it goes, the button there says what it does.
    window.history.back();
    await user.click(await screen.findByRole('button', { name: 'Ajouter à parts égales' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await posting(posted);
    expect(entryOf(posted[0])).toMatchObject({ version: 1, total: 6_000 });
  });

  it('asks of what everyone’s amounts leave, shared between all and added', async () => {
    const { user, posted } = await splitOfSixty();
    for (const [name, amount] of [
      ['Bruno (moi)', '20'],
      ['Alice', '20'],
      ['Chloé', '15,30'],
    ] as const) {
      await user.type(field(`Montant de ${name}`), amount);
    }
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: 'Il reste 4,70 € à attribuer',
      text: 'Chacun a déjà un montant : ce sont peut-être des frais, ou une erreur de saisie.',
      buttons: ['Partager à 3 et ajouter', 'Corriger les montants', 'Enregistrer à compléter'],
    });
    await user.click(button('Partager à 3 et ajouter'));
    await posting(posted);
    expect(entryOf(posted[0])).toMatchObject({ version: 2, total: 6_000, items: [{ amount: 470 }] });
    expect(JSON.stringify(entryOf(posted[0]))).not.toContain('"id"');
  });

  it('asks of a dish typed for nobody, out of what the others share, and saves it to complete', async () => {
    const { user, posted } = await splitOfSixty();
    await addItem(user, '12');
    expect(screen.getByText('1 plat à attribuer')).toBeDefined();
    expect(field('Montant de Alice').closest('li')?.textContent).toContain('16,00');
    await addItem(user, '13', 'Bruno (moi)');
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: 'Il reste 1 plat à attribuer',
      text: "Alice et Chloé n'ont encore rien. La dépense comptera dans les soldes une fois complète.",
      buttons: ['Enregistrer à compléter', 'Continuer la répartition'],
    });
    await user.click(button('Enregistrer à compléter'));
    await posting(posted);
    expect(entryOf(posted[0])).toMatchObject({
      version: 3,
      items: [
        { amount: 1_200, members: [] },
        { amount: 1_300, members: ['m2'] },
      ],
    });
  });

  it('offers no waiting in shares, only to share the dish or to go on', async () => {
    const { user, posted } = await splitOfSixty();
    await addItem(user, '12');
    await user.click(screen.getByRole('tab', { name: 'En parts' }));
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: 'Il reste 1 plat à attribuer',
      text: "En parts, tout doit être pour quelqu'un.",
      buttons: ['Le partager à 3 et ajouter', 'Continuer la répartition'],
    });
    await user.click(button('Le partager à 3 et ajouter'));
    await posting(posted);
    expect(entryOf(posted[0])).toMatchObject({
      version: 2,
      items: [{ amount: 1_200, members: expect.arrayContaining(['m1', 'm2', 'm3']) as string[] }],
    });
  });

  it('says in shares that a discount is given with the dish, and the card that it has nobody', async () => {
    const { user, posted } = await splitOfSixty();
    await addDiscount(user, '5');
    await user.click(button('Revenir à la dépense'));
    const card = () => screen.getByRole('region', { name: 'Répartition précisée' });
    expect(spokenText(card()).replace(/\s+/g, ' ')).toContain("Une remise de 5,00 € n'est pour personne");
    await user.click(button('Modifier la répartition'));
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: "Une remise de 5,00 € n'est pour personne",
      text: "Alice, Chloé et moi n'avons encore rien. La dépense comptera dans les soldes une fois complète.",
      buttons: ['Enregistrer à compléter', 'Continuer la répartition'],
    });
    await user.click(button('Continuer la répartition'));
    await addItem(user, '12');
    await user.click(screen.getByRole('tab', { name: 'En parts' }));
    await user.click(button('Ajouter'));
    expect(asked()).toStrictEqual({
      title: 'Il reste 1 plat à attribuer',
      text: "En parts, tout doit être pour quelqu'un, remise comprise.",
      buttons: ['Tout partager à 3 et ajouter', 'Continuer la répartition'],
    });
    expect(posted).toStrictEqual([]);
  });

  it('stays open under the second touch of a double touch, then closes by its backdrop', async () => {
    const { user, posted } = await splitOfSixty();
    await user.type(field('Montant de Bruno (moi)'), '14,90');
    await user.click(button('Ajouter'));
    await user.click(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog')).toBeDefined();
    await new Promise((resolve) => setTimeout(resolve, 450));
    await user.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posted).toStrictEqual([]);
  });

  it('tells the other errors first: without a title, its field and no question', async () => {
    const { user } = await openGroup(token, '/nouvelle-depense');
    await user.type(field('Montant'), '60');
    await user.click(button('Tous'));
    await user.click(button('Préciser la répartition'));
    await user.type(field('Montant de Alice'), '10');
    await user.click(button('Ajouter'));
    expect(await screen.findByText('Donne un titre.')).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('added then modified without network, stays to complete and asks nothing more, the second version starting from the first', async () => {
    let down = true;
    const { user, location, posted } = await splitOfSixty({ down: (_, init) => down && init?.method === 'POST' });
    await user.type(field('Montant de Bruno (moi)'), '14,90');
    await user.click(button('Ajouter'));
    await user.click(button('Les laisser compléter'));
    await user.click(await screen.findByRole('link', { name: 'Modifier' }));
    await user.type(field('Quoi'), ' du port');
    await user.click(button('Enregistrer'));
    expect(await screen.findByRole('heading', { name: 'Bar du port' })).toBeDefined();
    expect(at(location)).toMatch(/^\/operations\/[0-9a-f-]{36}$/);
    down = false;
    window.dispatchEvent(new Event('online'));
    await posting(posted, 2);
    expect(entryOf(posted[1])).toStrictEqual(entryOf(posted[0]));
    expect(posted[1]).toMatchObject({ title: 'Bar du port', basedOn: { revision: posted[0]?.revisionId, as: 'sent' } });
  });
});

describe('modifying a complete expense', () => {
  const pizzas = change({
    id: 'op-pizzas',
    date: '2026-11-06',
    title: 'Pizzas',
    author: 'm1',
    entry: {
      version: 1,
      kind: 'expense',
      payer: 'm1',
      total: 6_000,
      lines: [
        { member: 'm1', amount: 2_000 },
        { member: 'm2', weight: 1 },
        { member: 'm3', weight: 1 },
      ],
    },
  });

  it('asks nothing for a title, then who pays once its split changes, and can leave it to complete', async () => {
    const { user, posted } = await openGroup(token, '/operations/op-pizzas/modifier', { more: [pizzas] });
    await user.type(field('Quoi'), ' du port');
    await user.click(button('Enregistrer'));
    await posting(posted);
    expect(entryOf(posted[0])).toStrictEqual(entryOf(pizzas));
    await user.click(await screen.findByRole('link', { name: 'Modifier' }));
    await user.click(button('Modifier la répartition'));
    await user.clear(field('Montant de Alice'));
    await user.type(field('Montant de Alice'), '10');
    await user.click(button('Enregistrer'));
    expect(asked().title).toBe("2 personnes n'ont pas de montant");
    await user.click(button('Enregistrer à compléter'));
    await posting(posted, 2);
    expect(entryOf(posted[1])).toMatchObject({ version: 3, lines: [{ member: 'm1', amount: 1_000 }] });
    expect(await screen.findByRole('link', { name: 'Compléter' })).toBeDefined();
  });
});
