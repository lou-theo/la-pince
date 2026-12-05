import { expect, type Page, test } from '@playwright/test';

import { tokenFor } from '../src/groups.ts';
import { appUrl, openAs } from './app.ts';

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
