/* eslint-disable -- temporary diagnostic of the WebKit runs, reverted before merging */
import { expect, type Page } from '@playwright/test';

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

/** Opens the group of a link as one of its members, and waits for the service worker to control the page, so that it can reload offline. */
export async function openAs(page: Page, token: string, member: string): Promise<void> {
  if (process.env.CI !== undefined) {
    const t0 = Date.now();
    const log = (what: string) => {
      console.log(`DIAG ${String(Date.now() - t0).padStart(6)} ${what}`);
    };
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) log(`nav ${frame.url()}`);
    });
    page.on('console', (message) => {
      log(`console ${message.type()} ${message.text()}`);
    });
    page.on('pageerror', (error) => {
      log(`pageerror ${error.message}`);
    });
    page.on('response', (response) => {
      if (response.url().includes('emoji-catalog')) log(`catalog ${response.status()}`);
    });
    page.on('requestfailed', (request) => {
      log(`failed ${request.url()}`);
    });
    await page.addInitScript(() => {
      for (const type of ['input', 'focusin', 'focusout', 'change']) {
        document.addEventListener(
          type,
          (event) => {
            const target = event.target as HTMLInputElement;
            console.log(`ev ${type} ${target.tagName} ${target.name || target.id} [${target.value ?? ''}] connected=${String(target.isConnected)}`);
          },
          true,
        );
      }
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.removedNodes) {
            if (node instanceof Element && node.querySelector('input')) console.log(`removed ${node.tagName}.${node.className}`);
          }
        }
      }).observe(document, { childList: true, subtree: true });
    });
  }
  await page.goto(`${appUrl()}/g/${token}`);
  await page.getByRole('button', { name: member, exact: true }).click();
  await expect(page.getByText(`Je suis ${member}`)).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/** A member's name without the « (moi) » mark that names who I am. */
export function withoutMark(name: string): string {
  return name.replace(' (moi)', '');
}

/** Balance of each member as the balances tab shows it, in cents, by name without the « (moi) » mark, read from each line's name (« Basile, doit, 5,75 € »). */
export async function balances(page: Page): Promise<Map<string, number>> {
  await page.getByRole('link', { name: 'Soldes', exact: true }).click();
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
  return read;
}

/** `+1 234,56 €` or `-0,01 €` in cents. */
export function cents(text: string): number {
  const digits = text.replace(/[^\d,-]/g, '');
  const [units = '0', decimals = '00'] = digits.replace('-', '').split(',');
  const value = Number(units) * 100 + Number(decimals.padEnd(2, '0'));
  return digits.startsWith('-') ? -value : value;
}

/** Tells the app the network is back, as the browser does on `online`; the tests do not wait for the 30 s wake. */
export async function wake(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
}

/** Waits until nothing waits to be sent and a sync succeeded, from the line under the balances. */
export async function synced(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Soldes', exact: true }).click();
  await expect(page.getByText(/^Dernière synchro à \d\d:\d\d\.$/)).toBeVisible({ timeout: 20_000 });
}

/**
 * Enters an expense split equally between some members, from the expenses tab, by the add button and the grid of avatars; paid by who I am, or by
 * `paidBy`, chosen in the sheet of « Payé par ».
 */
export async function enterExpense(
  page: Page,
  expense: { readonly title: string; readonly amount: string; readonly between: readonly string[]; readonly paidBy?: string },
): Promise<void> {
  await page.getByRole('link', { name: 'Dépenses', exact: true }).click();
  await page.getByRole('link', { name: 'Ajouter une dépense' }).click();
  await page.getByLabel('Quoi', { exact: true }).fill(expense.title);
  await page.getByLabel('Montant', { exact: true }).fill(expense.amount);
  if (expense.paidBy !== undefined) {
    await page.getByRole('button', { name: /^Payé par / }).click();
    const sheet = page.getByRole('dialog', { name: 'Payé par' });
    await sheet.getByRole('button', { name: expense.paidBy, exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('button', { name: `Payé par ${expense.paidBy}`, exact: true })).toBeFocused();
  }
  await page.getByRole('button', { name: 'Personne', exact: true }).click();
  for (const member of expense.between) {
    // Who I am is named « (moi) » in the grid.
    await page.getByRole('button', { name: new RegExp(`^${member}( \\(moi\\))?$`) }).click();
  }
  await page.getByRole('button', { name: 'Ajouter à parts égales', exact: true }).click();
  await expect(page.getByRole('heading', { name: expense.title })).toBeVisible();
}
