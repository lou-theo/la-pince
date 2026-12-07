import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { seedTags } from '../src/tags.ts';
import { appUrl, openAs } from './app.ts';

test('the tags of an expense under its day, a version that added one in its history, restored without it, and gone with their type', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'tags-history');
  await seedTags(appUrl(), token);
  const api = (path: string) => new URL(`/api/groups/${token}${path}`, appUrl()).toString();
  const group = (await (await page.request.get(api(''))).json()) as { members: { id: string; name: string }[] };
  const idOf = (name: string) => group.members.find((member) => member.name === name)?.id ?? '';
  // Two versions written through the API, as another phone would: Resto, then Resto and Rallye.
  const id = crypto.randomUUID();
  const expense = {
    id,
    title: 'Fondue',
    date: new Date().toISOString().slice(0, 10),
    author: idOf('Basile'),
    entry: { version: 1, kind: 'expense', payer: idOf('Basile'), lines: [{ member: idOf('Agathe'), amount: 3_000 }] },
  };
  const written = await page.request.post(api('/operations'), {
    data: {
      operations: [
        { ...expense, revisionId: crypto.randomUUID(), tags: { category: 't-restaurant' } },
        { ...expense, revisionId: crypto.randomUUID(), tags: { category: 't-restaurant', event: 't-rally' } },
      ],
    },
  });
  expect(((await written.json()) as { results: { status: string }[] }).results.map((result) => result.status)).toStrictEqual(['written', 'written']);

  await openAs(page, token, 'Agathe');
  await page.locator(`a[href$="/operations/${id}"]`).click();
  const tags = page.getByRole('list', { name: 'Étiquettes' }).getByRole('listitem');
  await expect(tags).toHaveText(['Resto', 'Rallye']);

  await page.getByRole('link', { name: /^Modifiée par Basile .*Historique$/ }).click();
  const versions = page.locator('main ol > li');
  await expect(versions.nth(0)).toContainText('Basile · les étiquettes');
  await versions.nth(0).getByRole('button').first().click();
  await expect(versions.nth(0)).toContainText('Étiquette ajoutée : Rallye');

  await versions.nth(1).getByRole('button').first().click();
  await page.getByRole('button', { name: 'Restaurer la version 1' }).click();
  const sheet = page.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
  await expect(sheet).toContainText('Étiquette retirée : Rallye');
  await sheet.getByRole('button', { name: 'Restaurer' }).click();
  await expect(versions.nth(0)).toContainText("J'ai restauré la version 1");
  await expect(versions.nth(0)).toContainText('les étiquettes');
  await page.getByRole('link', { name: 'Retour à la dépense' }).click();
  await expect(tags).toHaveText(['Resto']);

  // « Catégorie » deleted by another phone: once read, the expense shows no tag of it.
  const deleted = await page.request.delete(api('/tag-types/category'));
  expect(deleted.status()).toBe(200);
  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Fondue' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Étiquettes' })).toHaveCount(0);
});
