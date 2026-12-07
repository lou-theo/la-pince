import { expect, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl, enterExpense, fillTitle, openAs, openTab, synced, wake } from './app.ts';

test('the history of an expense modified in another browser reads offline, a version not sent yet marked as such', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'history');
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Gaufres', amount: '9,00', between: ['Agathe', 'Basile'] });
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(page);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.getByRole('link', { name: /^Gaufres/ }).click();
  await second.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(second, 'Gaufres au sucre');
  await second.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(second.getByRole('heading', { name: 'Gaufres au sucre' })).toBeVisible();
  await second.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await synced(second);
  await other.close();

  // The modification read, then the network gone: every version is on the phone.
  await wake(page);
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /^Gaufres au sucre/ })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('link', { name: /^Gaufres au sucre/ }).click();
  await page.getByRole('link', { name: /^Modifiée par Basile .*Historique$/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Historique' })).toBeVisible();
  // The versions of the thread, not the lines of a version unfolded.
  const versions = page.locator('main ol > li');
  await expect(versions.nth(0)).toContainText('Basile · le titre');
  await expect(versions.nth(0)).toContainText(/Version 2 · /);
  await expect(versions.nth(1)).toContainText("J'ai ajouté la dépense");
  await expect(versions.nth(1)).toContainText('Ma part 4,50 €');
  await versions.nth(0).getByRole('button').click();
  await expect(versions.nth(0).getByText('Gaufres', { exact: true })).toBeVisible();

  // A modification made offline waits in the outbox: the history shows it, marked.
  await page.getByRole('link', { name: 'Retour à la dépense' }).click();
  await page.getByRole('link', { name: 'Modifier' }).click();
  await fillTitle(page, 'Gaufres au chocolat');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('heading', { name: 'Gaufres au chocolat' })).toBeVisible();
  await page.getByRole('link', { name: /Historique$/ }).click();
  await expect(versions.nth(0)).toContainText('Moi · le titre');
  await expect(versions.nth(0)).toContainText(/Version 3 · .* · en attente d'envoi/);
  await expect(page.getByText('Gaufres au chocolat · 9,00 € · version 3')).toBeVisible();
});

test('a version that changed only the captures of an expense says so, unfolds them and restores the version without them', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'history-captures');
  const api = (path: string) => new URL(`/api/groups/${token}${path}`, appUrl()).toString();
  const group = (await (await page.request.get(api(''))).json()) as { members: { id: string; name: string }[] };
  const idOf = (name: string) => group.members.find((member) => member.name === name)?.id ?? '';
  // Two versions written through the API, the second citing captures whose bytes were never sent: the server keeps the references alone, and the
  // history reads nothing but them.
  const id = crypto.randomUUID();
  const expense = {
    id,
    title: 'Crêpes',
    date: new Date().toISOString().slice(0, 10),
    entry: {
      version: 1,
      kind: 'expense',
      payer: idOf('Basile'),
      total: 1_200,
      lines: [
        { member: idOf('Agathe'), weight: 1 },
        { member: idOf('Basile'), weight: 1 },
      ],
    },
  };
  const captures = [{ version: 'a'.repeat(22) }, { version: 'b'.repeat(22) }];
  const written = await page.request.post(api('/operations'), {
    data: {
      operations: [
        { ...expense, revisionId: crypto.randomUUID(), author: idOf('Basile') },
        { ...expense, revisionId: crypto.randomUUID(), author: idOf('Basile'), captures },
      ],
    },
  });
  expect(((await written.json()) as { results: { status: string }[] }).results.map((result) => result.status)).toStrictEqual(['written', 'written']);

  await openAs(page, token, 'Agathe');
  // The corpus has its own « Crêpes »: this one by its address.
  await page.locator(`a[href$="/operations/${id}"]`).click();
  await page.getByRole('link', { name: /^Modifiée par Basile .*Historique$/ }).click();
  const versions = page.locator('main ol > li');
  await expect(versions.nth(0)).toContainText('Basile · les captures');
  await versions.nth(0).getByRole('button').first().click();
  await expect(versions.nth(0)).toContainText('2 captures ajoutées');

  // The first version differs only by its captures: restorable, the sheet saying the captures it takes off.
  await versions.nth(1).getByRole('button').first().click();
  await page.getByRole('button', { name: 'Restaurer la version 1' }).click();
  const sheet = page.getByRole('dialog', { name: 'Restaurer la version 1 ?' });
  await expect(sheet).toContainText('2 captures retirées');
  await sheet.getByRole('button', { name: 'Restaurer' }).click();
  await expect(versions.nth(0)).toContainText("J'ai restauré la version 1");
  await expect(versions.nth(0)).toContainText('les captures');
});
