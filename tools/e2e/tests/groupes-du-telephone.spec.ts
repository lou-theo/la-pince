import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl, enterExpense, openAs, synced, wake } from './app.ts';

const stored = (page: Page, key: string) => page.evaluate((name) => localStorage.getItem(name), key);

test('the groups an older app knew are taken over at the start of the app, then / opens the last one opened', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'phone-groups');
  await openAs(page, token, 'Agathe');
  await expect
    .poll(async () => JSON.parse((await stored(page, 'la-pince:groups')) ?? '{}') as unknown)
    .toMatchObject({
      version: 1,
      groups: [{ token, archived: false, balance: { member: expect.any(String) as unknown } }],
    });

  // As an older app left the phone: the last group under its old key, no list.
  await page.evaluate((last) => {
    localStorage.removeItem('la-pince:groups');
    localStorage.setItem('la-pince:last-group', last);
  }, token);
  await page.goto(`${appUrl()}/`);
  await expect(page).toHaveURL(`${appUrl()}/g/${token}`);
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  await expect.poll(() => stored(page, 'la-pince:last-group')).toBeNull();
  expect(JSON.parse((await stored(page, 'la-pince:groups')) ?? '{}')).toMatchObject({ groups: [{ token }] });

  await page.goto(`${appUrl()}/`);
  await expect(page).toHaveURL(`${appUrl()}/g/${token}`);
});

/** The databases of groups this browser keeps, by their hashed names. */
const groupDatabases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).filter((database) => database.name?.startsWith('la-pince-group-') === true).length);

/** Asks to remove the group shown from « Moi », and gives the sheet that answers. */
async function askRemoval(page: Page, member: string) {
  await page.getByRole('link', { name: `Je suis ${member}`, exact: true }).click();
  await page.getByRole('button', { name: 'Retirer ce groupe du téléphone' }).click();
  return page.getByRole('dialog');
}

test('a group removed leaves the phone, its copy and its photos with it, and the app opens the other one, then the base page', async ({
  page,
}, info) => {
  const token = tokenFor(info.project.name, 'removal');
  const other = tokenFor(info.project.name, 'removal-other');
  await openAs(page, other, 'Basile');
  await openAs(page, token, 'Agathe');
  expect(await groupDatabases(page)).toBe(2);
  // A photo of each group as the cache keeps it: only the removed group's goes.
  await page.evaluate(
    async (tokens) => {
      const cache = await caches.open('la-pince-photos');
      for (const group of tokens) {
        await cache.put(`/api/groups/${group}/members/m1/photos/v1`, new Response('photo', { headers: { 'Content-Type': 'image/jpeg' } }));
      }
    },
    [token, other],
  );
  const photos = () =>
    page.evaluate(async () => (await (await caches.open('la-pince-photos')).keys()).map((request) => new URL(request.url).pathname.split('/')[3]));

  const confirm = await askRemoval(page, 'Agathe');
  await expect(confirm.getByRole('heading', { name: 'Retirer ce groupe du téléphone ?' })).toBeVisible();
  await confirm.getByRole('button', { name: 'Retirer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${other}`);
  await expect(page.getByText('Je suis Basile')).toBeVisible();
  await expect.poll(() => groupDatabases(page)).toBe(1);
  await expect.poll(photos).toStrictEqual([other]);
  expect(JSON.parse((await stored(page, 'la-pince:groups')) ?? '{}')).toMatchObject({ groups: [{ token: other }] });

  await (await askRemoval(page, 'Basile')).getByRole('button', { name: 'Retirer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/`);
  await expect(page.getByRole('button', { name: 'Ouvrir' })).toBeVisible();
  await expect.poll(() => groupDatabases(page)).toBe(0);
  // The caches go after the database: the journal empties once they are dropped.
  await expect.poll(() => stored(page, 'la-pince:removals')).toBe('[]');
});

test('a group is not removed while an entry waits to be sent, and is once it left', async ({ page, context }, info) => {
  const token = tokenFor(info.project.name, 'removal-pending');
  await openAs(page, token, 'Agathe');
  await context.setOffline(true);
  await enterExpense(page, { title: 'Glaces', amount: '6,00', between: ['Agathe', 'Basile'] });
  await expect(page.getByText("En attente d'envoi")).toBeVisible();
  // The detail has no avatar of who I am in its bar: back to the list first.
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();

  const blocked = await askRemoval(page, 'Agathe');
  await expect(blocked.getByRole('heading', { name: '1 saisie pas encore envoyée' })).toBeVisible();
  await blocked.getByRole('button', { name: 'OK' }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}/moi`);
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();

  await context.setOffline(false);
  await wake(page);
  await synced(page);
  const confirm = await askRemoval(page, 'Agathe');
  await confirm.getByRole('button', { name: 'Retirer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/`);
  await expect.poll(() => groupDatabases(page)).toBe(0);
});
