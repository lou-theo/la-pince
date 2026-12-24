import { convertTricount } from '@la-pince/core';
import { expect } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, openAs, openTab, synced, test, wake } from './app.ts';

test('an income lightens the balances to the cent in two browsers, goes with its expense deleted, and comes back with it', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'income');
  const before = balancesByName(demoGroup(token));
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => {
    const member = members.find((candidate) => candidate.name === name);
    if (member === undefined) {
      throw new Error(`${name} is in the demo group`);
    }
    return member.id;
  };
  // An operation belongs to one group of the database, which both browsers share.
  const chaletId = `e2e-chalet-${info.project.name}`;
  const refundId = `e2e-refund-${info.project.name}`;
  const three = ['Agathe', 'Basile', 'Capucine'];
  /** The balances of the corpus, with what the test adds to those of the three. */
  const withAdded = (added: Readonly<Record<string, number>>) => new Map([...before].map(([name, cents]) => [name, cents + (added[name] ?? 0)]));

  // A chalet of 120,00 € Basile paid for the three, of which he is given 40,01 € back, in fixed amounts written through the API.
  const operation = (id: string, title: string, date: string, entry: object, fields: object = {}) => ({
    id,
    revisionId: `${id}-1`,
    title,
    date,
    author: idOf('Basile'),
    entry: { version: 1, payer: idOf('Basile'), ...entry },
    ...fields,
  });
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      operations: [
        operation(chaletId, 'Chalet réservé', '2026-12-08', {
          kind: 'expense',
          total: 12_000,
          lines: three.map((name) => ({ member: idOf(name), weight: 1 })),
        }),
        operation(
          refundId,
          'Geste du chalet',
          '2026-12-09',
          {
            kind: 'income',
            lines: [
              { member: idOf('Agathe'), amount: 1_334 },
              { member: idOf('Basile'), amount: 1_334 },
              { member: idOf('Capucine'), amount: 1_333 },
            ],
          },
          { refundOf: chaletId },
        ),
      ],
    }),
  });
  expect(await response.json()).toMatchObject({ results: [{ status: 'written' }, { status: 'written' }] });
  // 120,00 paid and 40,01 received, less a third of one and more of the other.
  const given = withAdded({ Agathe: -4_000 + 1_334, Basile: 12_000 - 4_000 - 4_001 + 1_334, Capucine: -4_000 + 1_333 });

  await openAs(page, token, 'Agathe');
  await synced(page);
  expect(await balances(page)).toStrictEqual(given);
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await synced(second);
  expect(await balances(second)).toStrictEqual(given);

  // Agathe reads it in the list, opens it, and its expense from it, which she deletes.
  await openTab(page, 'Dépenses');
  const line = page.getByRole('link', { name: /^Geste du chalet/ });
  await expect(line).toContainText(/Basile a reçu 40,01\s€/);
  await expect(line).toContainText(/On me doit\s*\+13,34\s€/);
  await line.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Revenu', exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Pour « Chalet réservé », 120,00\s€$/ }).click();
  await page.getByRole('button', { name: 'Supprimer la dépense' }).click();
  await expect(page.getByRole('dialog').getByText(/Les 40,01\s€ rendus seront supprimés aussi\./)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}/`);
  await expect(page.getByRole('link', { name: /^Geste du chalet/ })).toHaveCount(0);
  await synced(page);
  expect(await balances(page)).toStrictEqual(before);

  // Basile, on the income, sees it gone with the expense, which he restores: both are back, for Agathe too.
  await second.goto(`${appUrl()}/g/${token}/operations/${refundId}`);
  await wake(second);
  await expect(second.getByRole('heading', { level: 1, name: 'Revenu supprimé' })).toBeVisible();
  await expect(second.getByRole('button', { name: 'Restaurer' })).toHaveCount(0);
  await second.getByRole('link', { name: 'Supprimé avec « Chalet réservé »' }).click();
  await second.getByRole('button', { name: 'Restaurer', exact: true }).click();
  await expect(second.getByRole('dialog').getByText(/Les 40,01\s€ rendus reviennent aussi\./)).toBeVisible();
  await second.getByRole('dialog').getByRole('button', { name: 'Restaurer', exact: true }).click();
  await expect(second.getByRole('status').getByText('Dépense restaurée')).toBeVisible();
  await synced(second);
  expect(await balances(second)).toStrictEqual(given);
  await other.close();
  await wake(page);
  await expect.poll(() => balances(page)).toStrictEqual(given);
});
