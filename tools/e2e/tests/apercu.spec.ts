import { expect } from '@playwright/test';

import { appUrl, test } from './app.ts';

test('a group just created sends the picture of its link preview, drawn by the phone, which the server keeps and serves', async ({ page }) => {
  const sent = page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/preview'));
  await page.goto(`${appUrl()}/nouveau-groupe`);
  await page.getByLabel('Nom du groupe').fill('Ski à Morzine');
  await page.getByLabel('Ton prénom').fill('Agathe');
  await page.getByRole('button', { name: 'Créer le groupe' }).click();
  expect((await sent).status()).toBe(200);

  const token = new URL(page.url()).pathname.split('/')[2] ?? '';
  const size = await page.evaluate(async (address) => {
    const group = (await (await fetch(address)).json()) as { preview?: { version: string } };
    const picture = await fetch(`/api/previews/${group.preview?.version ?? 'none'}`);
    const bitmap = await createImageBitmap(await picture.blob());
    // The group's own picture, kept for a year, not the common one given to an unknown version.
    return { type: picture.headers.get('Content-Type'), cache: picture.headers.get('Cache-Control'), width: bitmap.width, height: bitmap.height };
  }, `/api/groups/${token}`);
  expect(size).toStrictEqual({ type: 'image/png', cache: 'public, max-age=31536000, immutable', width: 1200, height: 630 });
});
