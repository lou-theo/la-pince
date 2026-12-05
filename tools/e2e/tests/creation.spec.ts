import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl, openAs } from './app.ts';

/** Fills « Nouveau groupe »: the name, my first name, the others as tags, the last one typed without « + ». */
async function fill(page: Page, title: string, others: readonly string[]) {
  await page.getByLabel('Nom du groupe').fill(title);
  await page.getByLabel('Ton prénom').fill('Agathe');
  const field = page.getByRole('textbox', { name: 'Avec qui ?' });
  for (const [index, name] of others.entries()) {
    await field.fill(name);
    if (index < others.length - 1) {
      await page.getByRole('button', { name: 'Ajouter ce prénom' }).click();
    }
  }
}

const create = (page: Page) => page.getByRole('button', { name: 'Créer le groupe' });
const tokenOf = (url: string) => new URL(url).pathname.split('/')[2] ?? '';

test('a group created from the base page opens as its creator with « Invite les autres », another browser finds every first name by its link, and « Mes groupes » holds it', async ({
  page,
  browser,
}, info) => {
  await openAs(page, tokenFor(info.project.name, 'creation-other'), 'Basile');
  await page.goto(`${appUrl()}/lien`);
  await page.getByRole('link', { name: 'Créer un groupe' }).click();
  await expect(page).toHaveURL(`${appUrl()}/nouveau-groupe`);
  await fill(page, 'Ski à Morzine', ['Basile', 'Capucine', 'Gaspard']);
  await create(page).click();

  const invite = page.getByRole('dialog', { name: 'Invite les autres' });
  await expect(invite).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`^${appUrl()}/g/[A-Za-z0-9_-]{43}$`));
  const token = tokenOf(page.url());
  await invite.getByRole('button', { name: 'Plus tard' }).click();
  await expect(invite).toBeHidden();
  await expect(page.getByText('Je suis Agathe')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Ski à Morzine' })).toBeVisible();

  const other = await browser.newContext();
  const second = await other.newPage();
  await second.goto(`${appUrl()}/g/${token}`);
  await expect(second.getByRole('heading', { name: 'Qui suis-je ?' })).toBeVisible();
  for (const name of ['Agathe', 'Basile', 'Capucine', 'Gaspard']) {
    await expect(second.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await other.close();

  await page.getByRole('button', { name: /, changer de groupe$/ }).click();
  const rows = page.getByRole('dialog', { name: 'Mes groupes' }).getByRole('link', { name: /^(?!Rejoindre)/ });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect(rows.first()).toContainText('Ski à Morzine');
});

test.describe(() => {
  // WebKit sends the requests of a page its service worker controls past `page.route`: blocked here, the answer to lose is the server's own.
  test.use({ serviceWorkers: 'block' });

  test('a creation whose answer is lost, tried again, makes one group', async ({ page }) => {
    const sent: string[] = [];
    let lost = false;
    await page.route(/\/api\/groups\/[^/]+$/, async (route) => {
      if (route.request().method() !== 'PUT') {
        await route.fallback();
        return;
      }
      sent.push(`${route.request().url()} ${route.request().postData() ?? ''}`);
      // The group written on the server, its answer never reaching the phone.
      const response = await route.fetch();
      if (!lost) {
        lost = true;
        expect(response.status()).toBe(201);
        await route.abort('failed');
        return;
      }
      expect(response.status()).toBe(200);
      await route.fulfill({ response });
    });
    await page.goto(`${appUrl()}/nouveau-groupe`);
    await fill(page, 'Coloc', ['Basile']);
    await create(page).click();
    await expect(page.getByRole('alert')).toHaveText('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    await create(page).click();
    await expect(page.getByRole('dialog', { name: 'Invite les autres' })).toBeVisible();
    // The same token and the same body each time: the server answered the second with the group of the first (200).
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    await expect(page.getByText('Je suis Agathe')).toBeVisible();
  });
});

test('without network, « Créer le groupe » is grey, what was typed stays, and the button comes back with the network', async ({ page, context }) => {
  await page.goto(`${appUrl()}/nouveau-groupe`);
  await context.setOffline(true);
  await fill(page, 'Coloc', ['Basile']);
  await expect(page.getByText('Pas de réseau : la création demande une connexion.')).toBeVisible();
  await expect(create(page)).toHaveAttribute('aria-disabled', 'true');
  // Grey by `aria-disabled`, which Playwright waits on: pressed all the same, as a finger would.
  await create(page).click({ force: true });
  await expect(page).toHaveURL(`${appUrl()}/nouveau-groupe`);

  await context.setOffline(false);
  await expect(create(page)).toHaveAttribute('aria-disabled', 'false');
  await expect(page.getByLabel('Nom du groupe')).toHaveValue('Coloc');
  await expect(page.getByRole('textbox', { name: 'Avec qui ?' })).toHaveValue('Basile');
});
