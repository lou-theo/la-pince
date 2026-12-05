import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, cents, enterExpense, openAs, synced, wake } from './app.ts';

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

/** Opens « Mes groupes » from the title of the band, and gives its rows, the group shown first. */
async function groupRows(page: Page) {
  await page.getByRole('button', { name: /, changer de groupe$/ }).click();
  return page.getByRole('dialog', { name: 'Mes groupes' }).getByRole('link', { name: /^(?!Rejoindre)/ });
}

/** My balance in cents as a row of « Mes groupes » says it. */
function sheetBalance(text: string): number {
  // The amount alone: the title before it may hold digits, commas or dashes.
  const match = /(Je dois|En positif de) ([^€]+€)$/.exec(text);
  if (match === null) {
    if (text.endsWith('À jour')) {
      return 0;
    }
    throw new Error(`no balance in the row: ${text}`);
  }
  const [, standing, amount = ''] = match;
  return (standing === 'Je dois' ? -1 : 1) * cents(amount);
}

test('« Mes groupes » goes from one group to another, the balance of each equal to the cent to its tab, offline too', async ({
  page,
  context,
}, info) => {
  const token = tokenFor(info.project.name, 'sheet');
  const other = tokenFor(info.project.name, 'sheet-other');
  await openAs(page, token, 'Agathe');
  await openAs(page, other, 'Basile');

  let rows = await groupRows(page);
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  const shown = sheetBalance((await rows.nth(1).textContent()) ?? '');
  // Agathe's balance in the demo group is not 0: a row read as « À jour » by mistake would not pass.
  expect(shown).not.toBe(0);
  await rows.nth(1).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}`);
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  expect((await balances(page)).get('Agathe')).toBe(shown);

  await context.setOffline(true);
  rows = await groupRows(page);
  await rows.nth(1).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${other}`);
  await expect(page.getByText('Je suis Basile')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dépenses', exact: true })).toBeVisible();

  // The other group archived, as the list keeps it: folded under its count, shown once unfolded.
  await page.evaluate((archived) => {
    const list = JSON.parse(localStorage.getItem('la-pince:groups') ?? '{}') as { groups: { token: string; archived: boolean }[] };
    const groups = list.groups.map((entry) => (entry.token === archived ? { ...entry, archived: true } : entry));
    localStorage.setItem('la-pince:groups', JSON.stringify({ ...list, groups }));
  }, token);
  await page.getByRole('button', { name: /, changer de groupe$/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Mes groupes' });
  const archivedList = sheet.locator('ul').nth(1);
  await expect(archivedList).toBeHidden();
  await sheet.getByRole('button', { name: 'Archivés · 1' }).click();
  await expect(archivedList).toBeVisible();
});

test('a group archived from « Moi » goes under « Archivés », opens offline with its band, and comes back from it', async ({
  page,
  context,
}, info) => {
  const token = tokenFor(info.project.name, 'archive');
  const other = tokenFor(info.project.name, 'archive-other');
  await openAs(page, other, 'Basile');
  await openAs(page, token, 'Agathe');

  await page.getByRole('link', { name: 'Je suis Agathe', exact: true }).click();
  await page.getByRole('button', { name: 'Archiver ce groupe' }).click();
  await expect(page.getByRole('button', { name: 'Désarchiver ce groupe' })).toBeVisible();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}/moi`);
  await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
  await expect(page.getByText('Ce groupe est archivé')).toBeVisible();

  // The group shown archived, « Archivés » unfolded at once: the other group first, alone above it.
  let rows = await groupRows(page);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'true');
  await rows.first().click();
  await expect(page).toHaveURL(`${appUrl()}/g/${other}`);
  await expect(page.getByText('Ce groupe est archivé')).toBeHidden();
  await context.setOffline(true);
  rows = await groupRows(page);
  const sheet = page.getByRole('dialog', { name: 'Mes groupes' });
  await expect(rows).toHaveCount(1);
  await sheet.getByRole('button', { name: 'Archivés · 1' }).click();
  await expect(rows).toHaveCount(2);
  await rows.nth(1).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}`);
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  await expect(page.getByText('Ce groupe est archivé')).toBeVisible();

  await page.getByRole('button', { name: 'Désarchiver', exact: true }).click();
  await expect(page.getByText('Ce groupe est archivé')).toBeHidden();
  rows = await groupRows(page);
  await expect(rows).toHaveCount(2);
  await expect(sheet.getByRole('button', { name: /^Archivés/ })).toHaveCount(0);
});

test('a group whose link no longer works gives the way to « Mes groupes » and to its removal', async ({ page }, info) => {
  const other = tokenFor(info.project.name, 'archive-other');
  // A link this instance never had, as one replaced by a new import: kept in the list as a group taken over from an older app, without its copy.
  const gone = `e2e-${info.project.name}-gone`.padEnd(40, '0');
  await openAs(page, other, 'Basile');
  await page.evaluate((token) => {
    const list = JSON.parse(localStorage.getItem('la-pince:groups') ?? '{}') as { groups: unknown[] };
    localStorage.setItem('la-pince:groups', JSON.stringify({ ...list, groups: [{ token, archived: false, openedAt: Date.now() }, ...list.groups] }));
  }, gone);

  await page.goto(`${appUrl()}/`);
  await expect(page).toHaveURL(`${appUrl()}/g/${gone}`);
  await expect(page.getByRole('alert')).toContainText("Ce groupe n'existe pas");
  await page.getByRole('button', { name: 'Mes groupes' }).click();
  const sheet = page.getByRole('dialog', { name: 'Mes groupes' });
  await expect(sheet.getByText('Ce lien ne marche plus')).toBeVisible();
  await sheet.getByRole('button', { name: 'Fermer' }).click();
  await expect(sheet).toBeHidden();

  await page.getByRole('button', { name: 'Retirer ce groupe du téléphone' }).click();
  await page.getByRole('dialog', { name: 'Retirer ce groupe du téléphone ?' }).getByRole('button', { name: 'Retirer', exact: true }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${other}`);
  await expect(page.getByText('Je suis Basile')).toBeVisible();
  expect(JSON.parse((await stored(page, 'la-pince:groups')) ?? '{}')).toMatchObject({ groups: [{ token: other }] });
});

test('the base page, from « Mes groupes », adds a group by its link and leads back to the last one opened', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'base-page');
  const other = tokenFor(info.project.name, 'base-page-other');
  await openAs(page, token, 'Agathe');

  await page.getByRole('button', { name: /, changer de groupe$/ }).click();
  await page.getByRole('dialog', { name: 'Mes groupes' }).getByRole('link', { name: 'Rejoindre ou créer un groupe' }).click();
  await expect(page).toHaveURL(`${appUrl()}/lien`);
  await expect(page.getByRole('heading', { level: 1, name: 'Ajouter un groupe' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Partage les frais, garde tes amis' })).toBeVisible();
  // The phone holds a group: its profile offers the install, not this page.
  await expect(page.getByRole('button', { name: "Installer l'app" })).toHaveCount(0);
  await page.getByRole('link', { name: 'Retour au groupe' }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${token}`);
  await expect(page.getByText('Je suis Agathe')).toBeVisible();

  await page.goto(`${appUrl()}/lien`);
  await page.getByLabel('Colle le lien du groupe').fill(`${appUrl()}/g/${other}`);
  await page.getByRole('button', { name: 'Ouvrir' }).click();
  await expect(page).toHaveURL(`${appUrl()}/g/${other}`);
  await expect(page.getByRole('heading', { name: 'Qui suis-je ?' })).toBeVisible();
});
