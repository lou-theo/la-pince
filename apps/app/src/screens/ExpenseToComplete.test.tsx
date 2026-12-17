import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';
import { type GroupView, syncLine } from './view.ts';

// A link of its own for each opening: the copy an earlier one kept would show first.
let tests = 0;
const open = (path: string, lines: Record<string, number> = {}) =>
  openAsBruno(`demo-token-of-the-expense-to-complete-${String((tests += 1))}`.padEnd(40, '0'), path, {
    more: [
      change({
        id: 'op-bar',
        date: '2026-12-08',
        title: 'Bar',
        entry: {
          version: 3,
          kind: 'expense',
          payer: 'm1',
          total: 6_000,
          participants: ['m1', 'm2'],
          lines: Object.entries(lines).map(([member, amount]) => ({ member, amount })),
        },
      }),
    ],
  });

describe('an expense to complete written by a later version of the app', () => {
  it('leaves the list and the balances as they are without it', async () => {
    await open('/');
    expect(screen.getByRole('link', { name: /^Courses/ })).toBeDefined();
    expect(screen.queryByRole('link', { name: /^Bar/ })).toBeNull();
  });

  it.each(['/soldes', '/stats'])('does not stop %s from opening', async (path) => {
    await open(path);
    expect(screen.queryByText(/Bar/)).toBeNull();
    expect(screen.getByRole('navigation')).toBeDefined();
  });

  it.each([
    ['/operations/op-bar', "Cette dépense n'existe pas."],
    ['/operations/op-bar/modifier', "Cette dépense n'existe pas, ou elle a été supprimée."],
  ])('is said not to exist at %s, instead of failing', async (path, text) => {
    await open(path);
    expect(await screen.findByText(text)).toBeDefined();
  });

  it('is not counted among the entries the balances count, waiting to be sent', () => {
    const said = (waiting: readonly { readonly pending: boolean }[]) =>
      syncLine({ readAt: 0, pendingCount: 2, waiting } as unknown as GroupView).split('.')[0];
    expect(said([])).toBe('Ces soldes comptent 2 saisies non envoyées');
    expect(said([{ pending: true }, { pending: false }])).toBe('Ces soldes comptent 1 saisie non envoyée');
  });

  it('shows as any other expense once it misses nothing', async () => {
    await open('/operations/op-bar', { m1: 1_000, m2: 5_000 });
    expect(spokenText(document.body)).toMatch(/Bar[\s\S]*60,00/);
  });
});
