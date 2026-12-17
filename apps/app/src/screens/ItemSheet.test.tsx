import { itemIdSchema } from '@la-pince/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { ItemDraft } from '../model/operationForm.ts';
import { testGroup } from '../testing/group.ts';
import { ItemSheet } from './ItemSheet.tsx';
import type { GroupView } from './view.ts';

describe('the switch of a separate amount', () => {
  it('keeps where a line read on a receipt comes from, switched to an amount to pay and back', async () => {
    const user = userEvent.setup();
    const view = { me: 'm2', members: testGroup.members, nameOf: () => 'Bruno', photoOf: () => undefined, readAt: 0 } as unknown as GroupView;
    const read = { list: 'discounts', sources: [{ capture: 'capture-1', row: 4 }], unit: 300, amount: 500, touched: true } as const;
    const initial: ItemDraft = { label: 'Code promo', amount: '3,00', members: testGroup.members.map((member) => member.id), discount: true, read };
    const onDone = vi.fn<(item: ItemDraft) => void>();
    render(
      <ItemSheet
        view={view}
        members={testGroup.members}
        shortName={() => 'Moi'}
        initial={initial}
        isNew={false}
        reached={() => undefined}
        onDone={onDone}
        onClosed={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'À payer' }));
    await user.click(screen.getByRole('button', { name: 'Remise' }));
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(onDone).toHaveBeenCalledWith(initial);
  });

  it('keeps the identifier and the mark of common costs of a saved separate amount, switched to a discount and back', async () => {
    const user = userEvent.setup();
    const view = { me: 'm2', members: testGroup.members, nameOf: () => 'Bruno', photoOf: () => undefined, readAt: 0 } as unknown as GroupView;
    const members = testGroup.members.map((member) => member.id);
    const initial: ItemDraft = { id: itemIdSchema.parse('line-1'), common: true, label: 'Livraison', amount: '4,00', members };
    const onDone = vi.fn<(item: ItemDraft) => void>();
    render(
      <ItemSheet
        view={view}
        members={testGroup.members}
        shortName={() => 'Moi'}
        initial={initial}
        isNew={false}
        reached={() => undefined}
        onDone={onDone}
        onClosed={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Remise' }));
    await user.click(screen.getByRole('button', { name: 'À payer' }));
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(onDone).toHaveBeenCalledWith(initial);
  });
});
