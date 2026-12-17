import { convertTricount } from '@la-pince/core';
import { expect, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, openAs, openTab, synced, wake } from './app.ts';

test('an expense to complete shows on both phones without changing a balance, then counts to the cent once nothing is missing', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'to-complete');
  const before = balancesByName(demoGroup(token));
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => {
    const member = members.find((candidate) => candidate.name === name);
    if (member === undefined) {
      throw new Error(`${name} is in the demo group`);
    }
    return member.id;
  };
  // No screen enters one yet: every revision is written through the API, a bar of 60,00 € Basile paid for the three.
  const write = async (revision: number, amounts: Readonly<Record<string, number>>) => {
    const id = `e2e-bar-${info.project.name}`;
    const entry = {
      version: 3,
      kind: 'expense',
      payer: idOf('Basile'),
      total: 6_000,
      participants: ['Agathe', 'Basile', 'Capucine'].map(idOf),
      lines: Object.entries(amounts).map(([name, amount]) => ({ member: idOf(name), amount })),
    };
    const operation = { id, revisionId: `${id}-${String(revision)}`, title: 'Bar du port', date: '2026-12-08', author: idOf('Basile'), entry };
    const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operations: [operation] }),
    });
    expect(await response.json()).toMatchObject({ results: [{ status: 'written' }] });
  };

  await write(1, { Basile: 1_490 });
  await openAs(page, token, 'Agathe');
  await synced(page);
  expect(await balances(page)).toStrictEqual(before);
  await openTab(page, 'Stats');
  await expect(page.getByText('Bar du port')).toHaveCount(0);
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /^Bar du port.*Je dois\s*compléter$/ })).toBeVisible();

  // The banner presses both filters, which the statistics follow with nothing to count, until « À compléter » is taken out there.
  const banner = page.getByRole('button', { name: /^Je dois compléter 1 dépense\s*Bar du port$/ });
  const pill = page.getByRole('button', { name: /^À compléter/ });
  await banner.click();
  await expect(banner).toHaveCount(0);
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await expect(pill).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Je dois compléter · 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Bar du port.*60,00\s€ ·\s8\sdéc\./ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Chiffres de la liste' })).toContainText(
    /Pas encore dans les soldes60,00\s€1 dépenseje dois la compléter/,
  );
  await openTab(page, 'Stats');
  await expect(page.getByText(/^Les dépenses à compléter ne comptent pas encore dans les statistiques/)).toBeVisible();
  await page.getByRole('button', { name: 'Retirer « À compléter »' }).click();
  await expect(page.getByRole('region', { name: 'Chiffres clés' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Modifier les filtres : Me concerne', exact: true })).toBeVisible();
  await openTab(page, 'Dépenses');
  await expect(pill).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Me concerne' }).click();
  await expect(banner).toBeVisible();

  // Another phone, without network since it read it: its detail opens from its own copy.
  const context = await browser.newContext();
  const other = await context.newPage();
  await openAs(other, token, 'Capucine');
  await synced(other);
  await context.setOffline(true);
  await openTab(other, 'Dépenses');
  await other.getByRole('link', { name: /^Bar du port/ }).click();
  await expect(other.getByText(/^À compléter : il reste 45,10\s€ à attribuer\. Pas encore dans les soldes\.$/)).toBeVisible();
  await expect(other.getByRole('link', { name: 'Modifier' })).toHaveCount(0);

  await write(2, { Basile: 1_490, Agathe: 1_790, Capucine: 2_720 });
  await wake(page);
  const added: Readonly<Record<string, number>> = { Agathe: -1_790, Basile: 4_510, Capucine: -2_720 };
  const counted = new Map([...before].map(([name, cents]) => [name, cents + (added[name] ?? 0)]));
  await expect.poll(() => balances(page)).toStrictEqual(counted);
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /^Bar du port/ })).not.toContainText('compléter');
  await expect(banner).toHaveCount(0);
  await expect(pill).toHaveText('À compléter');

  await context.setOffline(false);
  await wake(other);
  await expect(other.getByRole('link', { name: 'Modifier' })).toBeVisible();
  await expect(other.getByText(/À compléter/)).toHaveCount(0);
  expect(await balances(other)).toStrictEqual(counted);
  await context.close();
});
