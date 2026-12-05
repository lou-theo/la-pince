import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl } from './app.ts';

/** A picture of flat color drawn by the page's canvas (generated, never a photo of a person), as PNG. */
async function picture(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 400;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no 2d context');
    }
    context.fillStyle = 'rgb(40 180 60)';
    context.fillRect(0, 0, 400, 400);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  return Buffer.from(base64, 'base64');
}

test('who is not in the list joins the group with a photo, seen by another phone, where a member without a photo is offered to add one', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'arrival');
  await page.goto(`${appUrl()}/g/${token}`);
  await expect(page.getByText('Étape 1 sur 2')).toBeAttached();
  await page.getByRole('button', { name: 'Je ne suis pas dans la liste' }).click();
  await expect(page.getByRole('heading', { name: 'Ajoute-toi au groupe' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Ajouter une photo (facultatif)' }).click();
  await (await chooser).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: await picture(page) });
  await expect(page.getByRole('button', { name: 'Changer la photo choisie' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Prénom' }).fill('Zoé');
  await page.getByRole('button', { name: 'Rejoindre le groupe' }).click();
  await expect(page.getByText('Je suis Zoé')).toBeVisible();

  const other = await browser.newContext();
  const second = await other.newPage();
  await second.goto(`${appUrl()}/g/${token}`);
  await second.getByRole('button', { name: 'Capucine', exact: true }).click();
  await expect(second.getByRole('heading', { name: 'Salut Capucine !' })).toBeVisible();
  await expect(second.getByText('Étape 2 sur 2')).toBeAttached();
  await second.getByRole('button', { name: 'Plus tard', exact: true }).click();
  await expect(second.getByText('Je suis Capucine')).toBeVisible();
  await second.goto(`${appUrl()}/g/${token}/moi/groupe`);
  const zoe = second.getByRole('link', { name: 'Zoé', exact: true }).locator('img');
  await expect.poll(() => zoe.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  await other.close();
});
