import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';

const token = 'demo-token-of-the-operation-list-tests-01';

/** The line of my balance over the list, its name and its text, spaces made plain. */
const balanceLine = () => {
  const line = screen.getByRole('link', { name: /voir les soldes$/ });
  return { name: line.getAttribute('aria-label')?.replace(/\s/g, ' '), text: line.textContent.replace(/\s/g, ' ') };
};

describe('balance over the list', () => {
  it('says what I owe the group, and leads to the balances', async () => {
    // Bruno owes 20,00 € of Alice's shopping.
    const { user, location } = await openAsBruno(token, '/');
    expect(balanceLine()).toStrictEqual({ name: 'Je dois 20,00 € au groupe, voir les soldes', text: 'Je dois 20,00 € au groupeSoldes' });
    // The amount stands out from the sentence.
    const line = screen.getByRole('link', { name: /voir les soldes$/ });
    expect(within(line).getByText(/^20,00/).tagName).toBe('SPAN');
    await user.click(line);
    expect(location.history.at(-1)).toBe(`/g/${token}/soldes`);
  });

  it('says how much I am ahead, from the cent', async () => {
    await openAsBruno(token, '/', { more: [change({ id: 'op-train', date: '2026-11-06', title: 'Train', payer: 'm2', lines: [['m1', 2_001]] })] });
    expect(balanceLine().name).toBe('Je suis en positif de 0,01 €, voir les soldes');
  });

  it('says I am settled with everyone at zero', async () => {
    await openAsBruno(token, '/', { more: [change({ id: 'op-train', date: '2026-11-06', title: 'Train', payer: 'm2', lines: [['m1', 2_000]] })] });
    expect(balanceLine()).toStrictEqual({
      name: 'Je suis à jour avec tout le monde, voir les soldes',
      text: 'Je suis à jour avec tout le mondeSoldes',
    });
  });
});
