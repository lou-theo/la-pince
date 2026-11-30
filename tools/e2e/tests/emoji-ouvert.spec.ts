import { expect, type Locator, type Page, test } from '@playwright/test';

import { createGroupEmoji, drawnPng, type Rgba } from '../src/groupEmoji.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, enterExpense, fillField, openAs, searchEmoji, synced } from './app.ts';

// Images drawn by the tests (flat colors), never a real picture: the repo is public.
const RED: Rgba = [210, 40, 40, 255];
const GREEN: Rgba = [40, 160, 70, 255];
const disc = (color: Rgba) => drawnPng(128, 128, (x, y) => ((x - 64) ** 2 + (y - 64) ** 2 < 50 ** 2 ? color : [0, 0, 0, 0]));

/** Opens an emoji of the group from my page, by the screen of the emoji and its line, as a person does. */
async function openEmoji(page: Page, member: string, name: string): Promise<void> {
  await page.getByRole('link', { name: `Je suis ${member}`, exact: true }).click();
  await page.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await page.getByRole('link', { name: 'Emoji du groupe', exact: true }).click();
  await page.getByRole('link', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** The color of the middle pixel of an image, decoded by the browser from its address. */
async function middleOf(image: Locator): Promise<number[]> {
  const src = await image.getAttribute('src');
  expect(src).not.toBeNull();
  return image.page().evaluate(async (address) => {
    const bitmap = await createImageBitmap(await (await fetch(address)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    context.drawImage(bitmap, 0, 0);
    return [...context.getImageData(bitmap.width / 2, bitmap.height / 2, 1, 1).data];
  }, src ?? '');
}

/**
 * Waits until the line of an expense on the list of the group of `token` shows `expected` before its title: an emoji's characters, or the address
 * of its image. The page reloaded shows the copy the phone keeps until the group is read again.
 */
async function expectLineEmoji(page: Page, token: string, title: string, expected: string | RegExp): Promise<void> {
  await page.goto(`${appUrl()}/g/${token}`);
  const line = page.getByRole('link', { name: new RegExp(`^${title} `) });
  await expect(line).toBeVisible();
  const shown = async () => {
    const image = line.locator('img').first();
    return (await image.count()) > 0 ? image.getAttribute('src') : line.locator('[aria-hidden="true"]').first().textContent();
  };
  await expect.poll(shown).toMatch(expected);
}

/** Asks to delete the emoji opened, and waits for the catalog the suggestions of its replacement read. */
async function askDeletion(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: "Supprimer l'emoji" }).click();
  const dialog = page.getByRole('dialog', { name: /^Supprimer « .* »\s\?$/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[aria-busy="true"]')).toHaveCount(0);
  return dialog;
}

test('an emoji opened is renamed, gets a keyword and a new image, which another browser sees', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'emoji-open');
  await createGroupEmoji(appUrl(), token, { id: 'e2e-zorglub', name: 'Zorglub', png: disc(RED) });
  await openAs(page, token, 'Agathe');
  await openEmoji(page, 'Agathe', 'Zorglub');

  await page.getByRole('button', { name: 'Renommer « Zorglub »' }).click();
  await fillField(page.getByRole('textbox', { name: 'Nom' }), 'Zorglub vert');
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Zorglub vert' })).toBeVisible();

  const tags = page.getByRole('group', { name: 'Mots-clés (facultatif)' });
  const keyword = page.getByRole('textbox', { name: 'Ajouter un mot-clé' });
  await fillField(keyword, 'martien', tags);
  await keyword.press('Enter');
  await expect(tags.getByText('martien', { exact: true })).toBeVisible();
  await expect(tags).toHaveAttribute('aria-busy', 'false');

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: "Remplacer l'image" }).click();
  await (await chooser).setFiles({ name: 'vert.png', mimeType: 'image/png', buffer: disc(GREEN) });
  const replacing = page.getByRole('region', { name: "Remplacer l'image" });
  await expect(replacing.getByText('Image choisie, 128 px')).toBeVisible();
  await replacing.getByRole('button', { name: 'Remplacer', exact: true }).click();
  await expect(replacing).toBeHidden();
  expect(await middleOf(page.getByRole('main').locator('img').first())).toStrictEqual([...GREEN]);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await second.getByRole('link', { name: 'Je suis Basile', exact: true }).click();
  await second.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await second.getByRole('link', { name: 'Emoji du groupe', exact: true }).click();
  await second.getByRole('searchbox', { name: 'Rechercher par nom ou mot-clé' }).fill('martien');
  const line = second.getByRole('link', { name: /^Zorglub vert/ });
  await expect(line).toBeVisible();
  expect(await middleOf(line.locator('img'))).toStrictEqual([...GREEN]);
  await other.close();
});

test('an emoji used by an expense, deleted for 🍻, shows 🍻 on the line of the expense in another browser', async ({ page, browser }, info) => {
  const token = tokenFor(info.project.name, 'emoji-open');
  await createGroupEmoji(appUrl(), token, { id: 'e2e-pintouze', name: 'Pintouze', keywords: ['apéro'], png: disc(RED) });
  await openAs(page, token, 'Agathe');
  // A title that is the name of the emoji suggests it first, and the expense is saved with it.
  await enterExpense(page, { title: 'Pintouze', amount: '6,00', between: ['Agathe'] });
  await expectLineEmoji(page, token, 'Pintouze', /\/emoji\/e2e-pintouze\/images\//);
  await synced(page);

  await openEmoji(page, 'Agathe', 'Pintouze');
  await expect(page.getByText('Utilisé par 1 dépense')).toBeVisible();
  const dialog = await askDeletion(page);
  await expect(dialog.getByText('Utilisé par 1 dépense. Elles afficheront à la place :')).toBeVisible();
  // Nothing chosen beforehand.
  await expect(dialog.getByRole('button', { pressed: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Supprimer', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await dialog.getByRole('group', { name: 'Remplaçant' }).getByRole('button').filter({ hasText: '🍻' }).click();
  await dialog.getByRole('button', { name: 'Supprimer et remplacer par 🍻' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Emoji du groupe' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Pintouze/ })).toHaveCount(0);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await expectLineEmoji(second, token, 'Pintouze', /^🍻$/);
  await other.close();
});

test('deleted in a chain, A for B then B for none, the expense of A shows the default emoji', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'emoji-open');
  await createGroupEmoji(appUrl(), token, { id: 'e2e-alpha', name: 'Alphonzo', png: disc(RED) });
  await createGroupEmoji(appUrl(), token, { id: 'e2e-beta', name: 'Bétazor', png: disc(GREEN) });
  await openAs(page, token, 'Agathe');
  await enterExpense(page, { title: 'Alphonzo', amount: '2,00', between: ['Agathe'] });
  await expectLineEmoji(page, token, 'Alphonzo', /\/emoji\/e2e-alpha\/images\//);

  await openEmoji(page, 'Agathe', 'Alphonzo');
  const first = await askDeletion(page);
  await first.getByRole('button', { name: 'Chercher un autre emoji' }).click();
  const sheet = page.getByRole('dialog', { name: 'Choisir un emoji' });
  await searchEmoji(sheet, 'betazor');
  await sheet.getByRole('region', { name: 'Emoji du groupe' }).getByRole('button', { name: 'Bétazor', exact: true }).click();
  await expect(sheet).toBeHidden();
  await first.getByRole('button', { name: 'Supprimer et remplacer par « Bétazor »' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Emoji du groupe' })).toBeVisible();
  await expectLineEmoji(page, token, 'Alphonzo', /\/emoji\/e2e-beta\/images\//);

  await openEmoji(page, 'Agathe', 'Bétazor');
  // The expense of the emoji deleted for it counts.
  await expect(page.getByText('Utilisé par 1 dépense')).toBeVisible();
  const second = await askDeletion(page);
  await second.getByRole('button', { name: 'Aucun emoji' }).click();
  await second.getByRole('button', { name: 'Supprimer', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Emoji du groupe' })).toBeVisible();
  // The group has no icon: the default emoji is the mascot.
  await expectLineEmoji(page, token, 'Alphonzo', /^\/logo\.svg$/);
});
