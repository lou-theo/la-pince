import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, refundedChalet } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

// A link of its own for each opening: the copy an earlier one kept would show first.
let tests = 0;
const openChalet = (more: NonNullable<Parameters<typeof openGroup>[2]>['more'] = []) =>
  openGroup(`demo-token-of-the-refunded-expense-${String((tests += 1))}`.padEnd(40, '0'), '/operations/op-chalet', { more });

const plain = (element: Element) => spokenText(element).replace(/\s/g, ' ');

describe('an expense that has incomes', () => {
  const { chalet, chaletDeleted, refund, refundDeleted } = refundedChalet();
  const income = (id: string, amount: number) =>
    change({ id, date: '2026-12-03', title: 'Caution', kind: 'income', refundOf: 'op-chalet', payer: 'm2', lines: [['m1', amount]] });
  const second = income('op-second', 1_000);

  it.each([
    ['none', [], " Si elle a été remboursée, garde-la et indique l'argent rendu."],
    ['one', [refund], ' Les 30,00 € rendus seront supprimés aussi.'],
    ['one under 2 €', [income('op-small', 100)], ' 1,00 € rendu sera supprimé aussi.'],
    ['two', [refund, second], ' Les 40,00 € rendus en 2 fois seront supprimés aussi.'],
    ['one, the other deleted on its own', [refund, second, refundDeleted], ' Les 10,00 € rendus seront supprimés aussi.'],
  ])('says what its deletion takes along: %s', async (_, refunds, sentence) => {
    const { user } = await openChalet([chalet, ...refunds]);
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    expect(plain(within(screen.getByRole('dialog')).getByText(/^Elle disparaît/))).toBe(
      `Elle disparaît de la liste et des soldes de tous.${sentence}`,
    );
  });

  it.each([
    ['none', [], undefined],
    ['one', [refund], 'Les 30,00 € rendus reviennent aussi.'],
    ['two', [refund, second], 'Les 40,00 € rendus en 2 fois reviennent aussi.'],
    ['one deleted on its own', [refund, refundDeleted], undefined],
  ])('says what its restoration brings back: %s', async (_, refunds, sentence) => {
    const { user } = await openChalet([chalet, ...refunds, chaletDeleted]);
    await user.click(await screen.findByRole('button', { name: 'Restaurer' }));
    const said = /(Les )?\d+,\d\d € rendus?( en \d fois)? revien(t|nent) aussi\./.exec(plain(screen.getByRole('dialog')));
    expect(said?.[0]).toBe(sentence);
  });
});
