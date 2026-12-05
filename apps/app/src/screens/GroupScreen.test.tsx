import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { listPhoneGroups } from '../storage/phoneGroups.ts';
import { openAsBruno } from '../testing/group.ts';

const token = 'demo-token-of-the-group-screen-tests-012';

describe('screen of a group', () => {
  it('gives the list of groups my balance from the balances its home shows, an entry waiting to be sent counted', async () => {
    // The server never answers the entry: it stays in the outbox.
    const { user } = await openAsBruno(token, '', { hold: new Promise(() => undefined) });
    await waitFor(() => {
      expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -2_000 });
    });
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.type(screen.getByLabelText('Quoi'), 'Péage');
    await user.type(screen.getByLabelText('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter à parts égales' }));
    expect(await screen.findByRole('heading', { name: 'Péage' })).toBeDefined();

    // Bruno paid 10,00 € for Alice and himself: 5,00 € back towards him, in the list as on the balances.
    expect(listPhoneGroups()[0]?.balance).toStrictEqual({ member: 'm2', cents: -1_500 });
    // The detail has no bottom menu: back to the list first.
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    await user.click(await screen.findByRole('link', { name: 'Soldes' }));
    expect(screen.getByRole('link', { name: /^Bruno \(moi\).*15,00/ })).toBeDefined();
  });
});
