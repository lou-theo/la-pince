import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, refundedChalet } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

// A link of its own for each opening: the copy an earlier one kept would show first.
let tests = 0;
const nextToken = () => `demo-token-of-the-income-forms-${String((tests += 1))}`.padEnd(40, '0');

const amounts = (...lines: readonly (readonly [string, number])[]) => lines.map(([member, amount]) => ({ member, amount }));
const income = (entry: object) => ({ version: 2, kind: 'income', payer: 'm1', ...entry });

interface Shown {
  /** Its line in the list, after its title. */
  readonly list: string;
  readonly amount: string;
  readonly received: readonly string[];
  readonly heading: string;
  readonly split: readonly string[];
  /** Its version in the history. */
  readonly version: string;
}

/** The forms an income is written in, its fixed amounts the shares of the expense it gives money back on, and what Bruno reads of each. */
const forms: Record<string, { readonly entry: object; readonly shown: Shown }> = {
  'fixed amounts that differ': {
    entry: { version: 1, kind: 'income', payer: 'm1', lines: amounts(['m1', 500], ['m2', 1_000], ['m3', 1_500]) },
    shown: {
      list: 'Alice a reçu 30,00 €On me doit10,00 €',
      amount: '30,00 €',
      received: ['Reçu par Alice30,00 €'],
      heading: 'En montants · 30,00 €',
      split: ['Moi10,00 €', 'Alice5,00 €', 'Chloé15,00 €'],
      version: 'Alice a ajouté le revenuVersion 1 · 30,00 €Ma part 10,00 €',
    },
  },
  'fixed amounts a cent apart': {
    entry: { version: 1, kind: 'income', payer: 'm1', lines: amounts(['m1', 3_333], ['m2', 3_334], ['m3', 3_333]) },
    shown: {
      list: 'Alice a reçu 100,00 €On me doit33,34 €',
      amount: '100,00 €',
      received: ['Reçu par Alice100,00 €'],
      heading: 'À parts égales · 33,33 € ou 33,34 € chacun',
      split: ['Moi33,34 €', 'Alice33,33 €', 'Chloé33,33 €'],
      version: 'Alice a ajouté le revenuVersion 1 · 100,00 €Ma part 33,34 €',
    },
  },
  // Pizzas of 20,00 with a code of 15,00 for Bruno, of which the 5,00 paid are given back.
  'a share below zero': {
    entry: income({ total: 1_333, lines: amounts(['m1', 667], ['m3', 666]), items: [{ amount: -833, members: ['m2'] }] }),
    shown: {
      list: 'Alice a reçu 5,00 €Je dois8,33 €',
      amount: '5,00 €',
      received: ['Reçu par Alice5,00 €'],
      heading: 'En montants · 5,00 €',
      split: ['Moije dois 8,33 €−8,33 €', 'Alice6,67 €', 'Chloé6,66 €'],
      version: 'Alice a ajouté le revenuVersion 1 · 5,00 €Ma part −8,33 €',
    },
  },
  'several who received it': {
    entry: income({ total: 3_000, coPayers: amounts(['m2', 1_200]), lines: amounts(['m1', 1_000], ['m2', 1_000], ['m3', 1_000]) }),
    shown: {
      list: 'Alice et moi avons reçu 30,00 €Je dois2,00 €',
      amount: '30,00 €',
      received: ['Alice18,00 €', 'Moi12,00 €'],
      heading: 'À parts égales · 10,00 € chacun',
      split: ['Moi10,00 €', 'Alice10,00 €', 'Chloé10,00 €'],
      version: 'Alice a ajouté le revenuVersion 1 · 30,00 €Reçu 12,00 €Ma part 10,00 €',
    },
  },
  'a share below zero and several who received it': {
    entry: income({
      total: 1_333,
      coPayers: amounts(['m2', 200]),
      lines: amounts(['m1', 667], ['m3', 666]),
      items: [{ amount: -833, members: ['m2'] }],
    }),
    shown: {
      list: 'Alice et moi avons reçu 5,00 €Je dois10,33 €',
      amount: '5,00 €',
      received: ['Alice3,00 €', 'Moi2,00 €'],
      heading: 'En montants · 5,00 €',
      split: ['Moije dois 10,33 €−8,33 €', 'Alice6,67 €', 'Chloé6,66 €'],
      version: 'Alice a ajouté le revenuVersion 1 · 5,00 €Reçu 2,00 €Ma part −8,33 €',
    },
  },
  'more than its expense': {
    entry: { version: 1, kind: 'income', payer: 'm1', lines: amounts(['m1', 4_000], ['m2', 4_000], ['m3', 4_000]) },
    shown: {
      list: 'Alice a reçu 120,00 €On me doit40,00 €',
      amount: '120,00 €',
      received: ['Reçu par Alice120,00 €'],
      heading: 'À parts égales · 40,00 € chacun',
      split: ['Moi40,00 €', 'Alice40,00 €', 'Chloé40,00 €'],
      version: 'Alice a ajouté le revenuVersion 1 · 120,00 €Ma part 40,00 €',
    },
  },
};

const plain = (element: Element | null | undefined) => (element === null || element === undefined ? '' : spokenText(element).replace(/\s/g, ' '));
const rows = (list: HTMLElement) => within(list).getAllByRole('listitem').map(plain);

describe('an income in each of the forms it is written in', () => {
  it.each(Object.entries(forms))('says the same amounts everywhere, and comes back as it was written: %s', async (_, { entry, shown }) => {
    const { chalet } = refundedChalet();
    const fields = { id: 'op-back', date: '2026-12-02', title: 'Geste', author: 'm1' };
    const written = change({ ...fields, refundOf: 'op-chalet', entry });
    const deleted = change({ ...fields, deleted: true, createdSeq: written.createdSeq });

    await openAsBruno(nextToken(), '/', { more: [chalet, written] });
    const line = screen.getByRole('link', { name: /^Geste / });
    expect(plain(line)).toContain(shown.list);
    cleanup();

    const opened = () => {
      const article = screen.getByRole('article');
      return {
        amount: plain(within(article).getByRole('heading', { level: 2 }).nextElementSibling),
        received:
          within(article).queryByRole('region', { name: 'Argent reçu' }) === null
            ? [...article.querySelectorAll('header p')].map(plain).filter((text) => text.startsWith('Reçu par'))
            : rows(within(article).getByRole('region', { name: 'Argent reçu' })),
        heading: plain(within(article).getByText(/^(En montants|À parts égales)/)),
        split: rows(within(article).getByRole('list', { name: 'Part de chacun' })),
        // Neither the amount nor the discount that writes the share below zero.
        hidden: [...article.querySelectorAll('*')].some((element) => /13,33|Sans nom/.test(element.textContent)),
      };
    };
    const detail = { received: shown.received, heading: shown.heading, split: shown.split, hidden: false };
    await openAsBruno(nextToken(), '/operations/op-back', { more: [chalet, written] });
    expect(opened()).toMatchObject(detail);
    expect(opened().amount).toContain(shown.amount);
    cleanup();

    await openAsBruno(nextToken(), '/operations/op-back/historique', { more: [chalet, written] });
    const card = await screen.findByText(/a ajouté le revenu/);
    expect(plain(card.closest('li'))).toContain(shown.version);
    cleanup();

    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-back', { more: [chalet, written, deleted] });
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ id: 'op-back', refundOf: 'op-chalet', entry: 'entry' in written ? written.entry : {} }]);
    // Once sent, « En attente d'envoi » gone.
    await waitFor(() => {
      expect(opened()).toMatchObject(detail);
    });
  });

  it('takes two incomes of one expense out of the list and the balances with it', async () => {
    const { chalet, chaletDeleted, refund } = refundedChalet();
    const more = [
      chalet,
      refund,
      change({ id: 'op-second', date: '2026-12-03', title: 'Caution', kind: 'income', refundOf: 'op-chalet', payer: 'm2' }),
    ];
    const balance = () =>
      screen
        .getByRole('link', { name: /voir les soldes$/ })
        .getAttribute('aria-label')
        ?.replace(/\s/g, ' ');
    await openAsBruno(nextToken(), '/', { more });
    expect(screen.getAllByRole('link', { name: /^(Geste commercial|Caution) / })).toHaveLength(2);
    // -20,00 of the shopping, -30,00 of the chalet, +10,00 of the first, -10,00 of the second, which he received for Alice.
    expect(balance()).toBe('Je dois 50,00 € au groupe, voir les soldes');
    cleanup();
    await openAsBruno(nextToken(), '/', { more: [...more, chaletDeleted] });
    expect(screen.queryAllByRole('link', { name: /^(Geste commercial|Caution) / })).toHaveLength(0);
    expect(balance()).toBe('Je dois 20,00 € au groupe, voir les soldes');
  });
});
