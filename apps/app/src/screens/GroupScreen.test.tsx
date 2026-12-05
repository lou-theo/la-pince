import * as core from '@la-pince/core';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { listPhoneGroups } from '../storage/phoneGroups.ts';
import { openAsBruno } from '../testing/group.ts';

// The core's own computation, watched without changing it: how many passes over the operations an entry costs before it shows.
vi.mock('@la-pince/core', async (importOriginal) => {
  const original = await importOriginal<typeof core>();
  return { ...original, computeBalances: vi.fn(original.computeBalances) };
});

const token = 'demo-token-of-the-group-screen-tests-012';

describe('screen of a group', () => {
  it('shows an entry and the balance of the list of groups from one pass over the operations', async () => {
    // The server never answers the entry: the outbox keeps it, and no read follows that would compute the balances again.
    const { user } = await openAsBruno(token, '', { hold: new Promise(() => undefined) });
    await waitFor(() => {
      expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -2_000 });
    });
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.type(screen.getByLabelText('Quoi'), 'Péage');
    await user.type(screen.getByLabelText('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    vi.mocked(core.computeBalances).mockClear();

    await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    expect(await screen.findByRole('heading', { name: 'Péage' })).toBeDefined();
    // Bruno paid 10,00 € for Alice and himself: the list counts the entry that waits, from the balances the home shows.
    expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -1_500 });
    expect(core.computeBalances).toHaveBeenCalledTimes(1);
  });
});
