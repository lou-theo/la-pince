import { expect, type Page, test } from '@playwright/test';

import { createGroupEmoji, drawnPng, twoImageGif } from '../src/groupEmoji.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, fillField, openAs } from './app.ts';

// Images drawn by the tests (flat colors), never a real picture: the repo is public.
const RED = [210, 40, 40, 255] as const;
const CLEAR = [0, 0, 0, 0] as const;

/** Opens the screen of the emoji of the group from my page, as a person does. */
async function openList(page: Page, member: string): Promise<void> {
  await page.getByRole('link', { name: `Je suis ${member}`, exact: true }).click();
  await page.getByRole('link', { name: 'Le groupe', exact: true }).click();
  await page.getByRole('link', { name: 'Emoji du groupe', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Emoji du groupe' })).toBeVisible();
}

/** Chooses a picture by the phone's chooser on the screen to import, then types the name once the picture is reduced. */
async function chooseAndName(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, name: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^(Choisir une image|Changer d'image)$/ }).click();
  await (await chooser).setFiles(file);
  const image = page.getByRole('group', { name: 'Choisir une image' });
  await expect(image.getByText(/^Image choisie, /)).toBeVisible();
  await fillField(page.getByRole('textbox', { name: 'Nom' }), name, image);
}

/** Size of the image of an emoji as stored, and the color of a few of its pixels, decoded by the browser. */
async function readImage(page: Page, name: string) {
  const src = await page.getByRole('listitem').filter({ hasText: name }).locator('img').getAttribute('src');
  expect(src).not.toBeNull();
  return page.evaluate(async (address) => {
    const bitmap = await createImageBitmap(await (await fetch(address)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    context.drawImage(bitmap, 0, 0);
    const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
    return { width: bitmap.width, height: bitmap.height, margin: at(128, 10), side: at(2, 128), middle: at(128, 128) };
  }, src ?? '');
}

test('a transparent picture in length, imported, keeps its margins transparent in a square of 256 px, and reaches another browser', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'emoji-import');
  await openAs(page, token, 'Agathe');
  await openList(page, 'Agathe');
  await page.getByRole('link', { name: 'Importer un emoji' }).click();
  // A red disc in the middle of 600 × 300, transparent around.
  const disc = drawnPng(600, 300, (x, y) => ((x - 300) ** 2 + (y - 150) ** 2 < 120 ** 2 ? RED : CLEAR));
  await chooseAndName(page, { name: 'rond.png', mimeType: 'image/png', buffer: disc }, 'Rond rouge');
  await expect(page.getByText('Image choisie, réduite à 256 px')).toBeVisible();
  await expect(page.getByText('Fond non transparent.')).toHaveCount(0);
  await fillField(page.getByRole('textbox', { name: 'Ajouter un mot-clé' }), 'cercle');
  await page.getByRole('textbox', { name: 'Ajouter un mot-clé' }).press('Enter');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Emoji du groupe' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Rond rouge' })).toContainText('pas encore utilisé');

  const image = await readImage(page, 'Rond rouge');
  expect([image.width, image.height]).toStrictEqual([256, 256]);
  // The margin above the picture and its own transparent edge stay transparent; the disc keeps its color.
  expect(image.margin[3]).toBe(0);
  expect(image.side[3]).toBe(0);
  expect(image.middle).toStrictEqual([...RED]);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await openList(second, 'Basile');
  await expect(second.getByRole('listitem').filter({ hasText: 'Rond rouge' })).toBeVisible();
  await second.getByRole('searchbox', { name: 'Rechercher par nom ou mot-clé' }).fill('cerc');
  await expect(second.getByRole('listitem')).toHaveCount(1);
  await second.goto(`${appUrl()}/g/${token}/nouvelle-depense`);
  await second.getByRole('group', { name: 'Emoji de la dépense' }).getByRole('button', { name: "Plus d'emoji" }).click();
  await expect(
    second
      .getByRole('dialog', { name: 'Choisir un emoji' })
      .getByRole('region', { name: 'Emoji du groupe' })
      .getByRole('button', { name: 'Rond rouge' }),
  ).toBeVisible();
  await other.close();
});

test('a picture with a background is said, without blocking the import', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'emoji-import');
  await openAs(page, token, 'Agathe');
  await openList(page, 'Agathe');
  await page.getByRole('link', { name: 'Importer un emoji' }).click();
  await chooseAndName(page, { name: 'carre.png', mimeType: 'image/png', buffer: drawnPng(300, 300, () => [40, 120, 200, 255]) }, 'Carré bleu');
  await expect(page.getByText('Fond non transparent.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ajouter', exact: true })).toHaveAttribute('aria-disabled', 'false');
  await page.getByRole('button', { name: 'Garder quand même' }).click();
  await expect(page.getByText('Fond non transparent.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Carré bleu' })).toBeVisible();
});

test('of an animated GIF, the first image is kept', async ({ page }, info) => {
  const token = tokenFor(info.project.name, 'emoji-import');
  await openAs(page, token, 'Agathe');
  await openList(page, 'Agathe');
  await page.getByRole('link', { name: 'Importer un emoji' }).click();
  await chooseAndName(page, { name: 'anime.gif', mimeType: 'image/gif', buffer: twoImageGif([210, 40, 40], [40, 40, 210], 300) }, 'Animé');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Animé' })).toBeVisible();
  const image = await readImage(page, 'Animé');
  expect(image.middle).toStrictEqual([...RED]);
});

test('a name another emoji has is refused before sending, accents and case aside; the + is greyed offline', async ({ page, context }, info) => {
  const token = tokenFor(info.project.name, 'emoji-import');
  await createGroupEmoji(appUrl(), token, { id: 'e2e-chef', name: 'Tête de chef' });
  await openAs(page, token, 'Agathe');
  await openList(page, 'Agathe');
  await page.getByRole('link', { name: 'Importer un emoji' }).click();
  await chooseAndName(page, { name: 'rond.png', mimeType: 'image/png', buffer: drawnPng(64, 64, () => RED) }, 'TETE DE CHEF');
  await expect(page.getByText('Déjà pris par « Tête de chef » (majuscules et accents ne comptent pas).')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ajouter', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Fermer' }).click();
  await page.getByRole('button', { name: 'Oui, abandonner' }).click();

  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Importer un emoji' })).toBeDisabled();
  await expect(page.getByText(/^Pas de réseau\./)).toBeVisible();
  await context.setOffline(false);
});
