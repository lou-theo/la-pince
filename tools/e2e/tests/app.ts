import { changesResponseSchema } from '@la-pince/core';
import { expect, type Locator, type Page, test as base } from '@playwright/test';

export const appUrl = (): string => {
  const url = process.env.E2E_APP_URL;
  if (url === undefined) {
    throw new Error('E2E_APP_URL is set by the global setup');
  }
  return url;
};

export const restoreUrl = (): string => {
  const url = process.env.E2E_RESTORE_URL;
  if (url === undefined) {
    throw new Error('E2E_RESTORE_URL is set by the global setup');
  }
  return url;
};

/**
 * Chooses a member in « Qui es-tu ? » and waits for the group. The groups of these tests have members without photos on an instance that keeps
 * them: « Salut <prénom> ! » follows the choice of such a member, passed by « Plus tard ».
 */
export async function chooseMember(page: Page, member: string): Promise<void> {
  await page.getByRole('button', { name: member, exact: true }).click();
  const profile = page.getByRole('heading', { name: `Salut ${member} !` });
  const chosen = page.getByText(`Je suis ${member}`);
  await expect(profile.or(chosen)).toBeVisible();
  if (await profile.isVisible()) {
    // Its own « Plus tard », in its form: the step of the notifications has one too.
    await page.locator('form').filter({ has: profile }).getByRole('button', { name: 'Plus tard', exact: true }).click();
  }
  await expect(chosen).toBeVisible();
}

// The last day of the demo corpus but one: « 12 mois », where the list and the statistics start, then keeps the whole corpus (25 November 2025 to
// 25 November 2026), whatever the day of the run.
const DEMO_DAY = '2026-11-24T12:00:00';

/**
 * The test of the specs that read the demo group: every browser context, the test's and those it opens, starts on `DEMO_DAY`, its time running on
 * from there. Never for a budget: Playwright's clock fakes `performance.now` too, which skews the times measured.
 */
export const test = base.extend<{ demoDay: undefined }>({
  demoDay: [
    async ({ context, browser }, use) => {
      await context.clock.setSystemTime(DEMO_DAY);
      const newContext = browser.newContext.bind(browser);
      // The contexts a test opens itself, as a second phone, set on the same day: `newContext` wrapped for the time of the test.
      browser.newContext = async (options) => {
        const opened = await newContext(options);
        await opened.clock.setSystemTime(DEMO_DAY);
        return opened;
      };
      try {
        await use(undefined);
      } finally {
        browser.newContext = newContext;
      }
    },
    { auto: true },
  ],
});

/** Opens the group of a link as one of its members, and waits for the service worker to control the page, so that it can reload offline. */
export async function openAs(page: Page, token: string, member: string): Promise<void> {
  await page.goto(`${appUrl()}/g/${token}`);
  await chooseMember(page, member);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/**
 * Types in a field once `busy` no longer says it is busy (`aria-busy`): what it waits for renders the screen again, and in WebKit a render that
 * falls during `fill` may put the field back to empty (cause not established). Read back at once, so that a text lost otherwise fails here.
 */
export async function fillField(field: Locator, value: string, busy?: Locator): Promise<void> {
  if (busy !== undefined) {
    await expect(busy).not.toHaveAttribute('aria-busy', 'true');
  }
  await field.fill(value);
  await expect(field).toHaveValue(value);
}

/** Types the title of an expense once its form holds the catalog of emoji (`fillField`). */
export async function fillTitle(page: Page, title: string): Promise<void> {
  await fillField(page.getByLabel('Quoi', { exact: true }), title, page.getByRole('group', { name: 'Emoji de la dépense' }));
}

/**
 * Types a search in the sheet of emoji once it holds the catalog, for the same reason as `fillTitle`: the sheet renders again when the catalog
 * arrives. Read back at once.
 */
export async function searchEmoji(sheet: Locator, text: string): Promise<void> {
  // The search field first: the sheet's content is only built once it is open, and an absent list is not busy either.
  const search = sheet.getByRole('searchbox', { name: 'Rechercher un emoji' });
  await expect(search).toBeVisible();
  await expect(sheet.locator('[aria-busy="true"]')).toHaveCount(0);
  await search.fill(text);
  await expect(search).toHaveValue(text);
}

/**
 * Opens a tab of the menu at the bottom, from an operation opened too: its detail has no menu, its bar leading back to the list first. Waits for
 * either, so that a screen still loading is not taken for one without them.
 */
export async function openTab(page: Page, name: 'Dépenses' | 'Soldes' | 'Stats'): Promise<void> {
  const tab = page.getByRole('link', { name, exact: true });
  const back = page.getByRole('link', { name: 'Retour aux dépenses' });
  await expect(tab.or(back).first()).toBeVisible();
  if (await back.isVisible()) {
    await back.click();
  }
  await tab.click();
}

/** A tab of the types of a new operation, in the band of its form. */
export const typeTab = (page: Page, name: 'Dépense' | 'Remboursement' | 'Revenu'): Locator =>
  page.getByRole('navigation', { name: 'Type' }).getByRole('button', { name, exact: true });

/** A member's name without the « (moi) » mark that names who I am. */
export function withoutMark(name: string): string {
  return name.replace(' (moi)', '');
}

/**
 * Balance of each member as the balances tab shows it, in cents, by name without the « (moi) » mark: the others read from the name of their line
 * (« Basile, doit, 5,75 € »), mine from the head of the screen (« Je dois 99,10 € »), under the name the band gives me (« Je suis Agathe »).
 */
export async function balances(page: Page): Promise<Map<string, number>> {
  await openTab(page, 'Soldes');
  const lines = page.getByRole('region', { name: 'Soldes' }).getByRole('link');
  await expect(lines.first()).toBeVisible();
  const read = new Map<string, number>();
  for (const line of await lines.all()) {
    const label = (await line.getAttribute('aria-label')) ?? '';
    const match = /^(.*), (?:(en positif|doit), (.*)|à jour)$/.exec(label);
    if (match === null) {
      throw new Error(`not a line of the balances: ${label}`);
    }
    const [, name = '', standing, amount = '0'] = match;
    read.set(withoutMark(name), (standing === 'doit' ? -1 : 1) * cents(amount));
  }
  const named = await page
    .getByRole('link', { name: /^Je suis / })
    .getByText(/^Je suis /)
    .textContent();
  const me = /^Je suis (.+)$/.exec(named ?? '')?.[1];
  const sentence = (await page.getByRole('region', { name: 'Mon solde' }).getByRole('paragraph').first().textContent()) ?? '';
  const mine = /^(?:(Je dois|On me doit) (.+)|Je suis à jour)$/.exec(sentence);
  if (me === undefined || mine === null || read.has(me)) {
    throw new Error(`not my balance: ${me ?? 'nobody'}, ${sentence}`);
  }
  const [, side, owed = '0'] = mine;
  read.set(me, (side === 'Je dois' ? -1 : 1) * cents(owed));
  return read;
}

/** `+1 234,56 €` or `-0,01 €` in cents. */
export function cents(text: string): number {
  // The app writes a share below zero with a true minus (`formatCents`), a field with a hyphen.
  const digits = text.replace(/\u2212/g, '-').replace(/[^\d,-]/g, '');
  const [units = '0', decimals = '00'] = digits.replace('-', '').split(',');
  const value = Number(units) * 100 + Number(decimals.padEnd(2, '0'));
  return digits.startsWith('-') ? -value : value;
}

/** Tells the app the network is back, as the browser does on `online`; the tests do not wait for the 30 s wake. */
export async function wake(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
}

/**
 * Waits until nothing the balances count waits to be sent, from the line under the balances that leaves once all is sent: an expense to complete still in
 * the outbox does not show there (`expectVersions`).
 */
export async function synced(page: Page): Promise<void> {
  await openTab(page, 'Soldes');
  await expect(page.getByRole('heading', { name: 'Soldes', exact: true })).toBeAttached();
  await expect(page.getByText(/^Ces soldes comptent/)).toHaveCount(0, { timeout: 20_000 });
}

/** Waits until the server holds this many versions of an operation, its deletion included. */
export async function expectVersions(token: string, id: string, count: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await fetch(`${appUrl()}/api/groups/${token}/changes`);
        return changesResponseSchema.parse(await response.json()).changes.filter((change) => change.id === id).length;
      },
      { timeout: 20_000 },
    )
    .toBe(count);
}

/** Expects the detail of an expense to complete to say what is left to give out, then who has nothing yet (`missing`), or nobody. */
export async function expectLeft(page: Page, amount: string, missing?: string): Promise<void> {
  const left = page.getByText('Reste à attribuer', { exact: true }).locator('..');
  await (missing === undefined
    ? expect(left).toHaveText(`Reste à attribuer${amount} €`)
    : expect(left).toContainText(`Reste à attribuer${amount} €${missing}`));
}

/** The identifier of the operation whose detail is shown. */
export const shownId = (page: Page): string => new URL(page.url()).pathname.split('/').at(-1) ?? '';

/** Opens a new expense from the expenses tab, by the add button, and types its title (`fillTitle`). */
export async function startExpense(page: Page, title: string): Promise<void> {
  await openTab(page, 'Dépenses');
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await fillTitle(page, title);
}

/** The button of the first step that adds the expense in equal shares, whatever it says each one gives. */
export const addEqually = /^Ajouter( à parts égales| · .*)?$/;

/** Takes who I am, alone checked in a new form, out of « Pour qui »: nobody is left there. */
export async function leaveMeOut(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: 'Pour qui' })
    .getByRole('button', { name: / \(moi\)$/, pressed: true })
    .click();
}

/**
 * Ends the expense `startExpense` opened: its amount split equally between some members by the grid of avatars, paid by who I am, or by `paidBy`,
 * chosen in the sheet of « Payé par »; saved, its detail shown.
 */
export async function finishExpense(
  page: Page,
  expense: { readonly title: string; readonly amount: string; readonly between: readonly string[]; readonly paidBy?: string },
): Promise<void> {
  await page.getByLabel('Montant', { exact: true }).fill(expense.amount);
  if (expense.paidBy !== undefined) {
    await page.getByRole('button', { name: /^Payé par / }).click();
    const sheet = page.getByRole('dialog', { name: 'Payé par' });
    await sheet.getByRole('button', { name: expense.paidBy, exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('button', { name: `Payé par ${expense.paidBy}`, exact: true })).toBeFocused();
  }
  await leaveMeOut(page);
  for (const member of expense.between) {
    // Who I am is named « (moi) » in the grid.
    await page.getByRole('button', { name: new RegExp(`^${member}( \\(moi\\))?$`) }).click();
  }
  await page.getByRole('button', { name: addEqually }).click();
  await expect(page.getByRole('heading', { name: expense.title })).toBeVisible();
}

/** Enters an expense split equally between some members, from the expenses tab (`startExpense`, `finishExpense`). */
export async function enterExpense(
  page: Page,
  expense: { readonly title: string; readonly amount: string; readonly between: readonly string[]; readonly paidBy?: string },
): Promise<void> {
  await startExpense(page, expense.title);
  await finishExpense(page, expense);
}
