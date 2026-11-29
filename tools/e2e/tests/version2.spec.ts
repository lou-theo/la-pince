import { computeEffect, convertTricount, operationBatchResponseSchema, operationSchema } from '@la-pince/core';
import { expect, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, openAs } from './app.ts';

test('an expense in version 2 written through the API shows its separate amounts and its payers, with balances equal to the core’s to the cent', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'version2');
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => members.find((member) => member.name === name)?.id;
  const nameOf = new Map(members.map((member) => [member.id, member.name]));
  // Sent through the API, so that the test holds this entry whatever the form writes: shares with decimals, two separate amounts that do not split
  // into whole cents, and a co-payer.
  const operation = operationSchema.parse({
    // The server knows operation ids across groups: one per browser.
    id: `e2e-version2-${info.project.name}`,
    revisionId: `e2e-version2-${info.project.name}-r1`,
    title: 'Dîner à trois',
    date: '2026-11-20',
    entry: {
      version: 2,
      kind: 'expense',
      payer: idOf('Basile'),
      coPayers: [{ member: idOf('Capucine'), amount: 3_000 }],
      total: 10_001,
      lines: [
        { member: idOf('Agathe'), weightHundredths: 150 },
        { member: idOf('Basile'), weightHundredths: 100 },
        { member: idOf('Capucine'), weightHundredths: 100 },
      ],
      items: [
        { label: 'Vin', amount: 2_500, members: [idOf('Capucine'), idOf('Agathe'), idOf('Basile')] },
        { amount: 1_000, members: [idOf('Agathe'), idOf('Capucine'), idOf('Basile')] },
      ],
    },
  });
  const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, { method: 'POST', body: JSON.stringify({ operations: [operation] }) });
  expect(operationBatchResponseSchema.parse(await response.json()).results).toMatchObject([{ status: 'written' }]);

  // The balances shown match the core's computation outside the app.
  const expected = balancesByName(demoGroup(token));
  const effect = 'entry' in operation ? computeEffect(operation.id, operation.entry) : undefined;
  if (effect === undefined) {
    throw new Error('the operation sent has an entry');
  }
  for (const payment of effect.payments) {
    const name = nameOf.get(payment.member) ?? payment.member;
    expected.set(name, (expected.get(name) ?? 0) + payment.amount);
  }
  for (const share of effect.shares) {
    const name = nameOf.get(share.member) ?? share.member;
    expected.set(name, (expected.get(name) ?? 0) - share.amount);
  }
  await openAs(page, token, 'Agathe');
  expect(await balances(page)).toStrictEqual(expected);

  await page.goto(`${appUrl()}/g/${token}/operations/${operation.id}`);
  const items = page.getByRole('region', { name: 'Montants à part' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Vin');
  await expect(items.nth(1)).toContainText('Sans nom');
  await expect(page.getByText('Payé par Basile et Capucine')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Paiements' }).getByRole('listitem')).toHaveText([/^Basile\s*70,01\s€$/, /^Capucine\s*30,00\s€$/]);
  await page.goto(`${appUrl()}/g/${token}/operations/${operation.id}/modifier`);
  await expect(page.getByText("Saisie avec une version plus récente de l'app : rouvre l'app pour la modifier.")).toBeVisible();
});
