import { convertTricount } from '@la-pince/core';
import { expect, test } from '@playwright/test';

import { balancesByName, demoGroup } from '../src/corpus.ts';
import { tokenFor } from '../src/groups.ts';
import { appUrl, balances, enterExpense, fillTitle, openAs, openTab, synced, wake } from './app.ts';

test('a revision the server refuses leaves the outbox without notice, the others going through', async ({ page, context, browser }, info) => {
  const token = tokenFor(info.project.name, 'refusal');
  await openAs(page, token, 'Agathe');
  await context.setOffline(true);
  await enterExpense(page, { title: 'Glaces acceptées', amount: '6,00', between: ['Agathe', 'Basile'] });
  // Left in the outbox by an older version of the app: it names someone who is not a member, which the app checks today before queuing.
  await page.evaluate(async (link) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(link));
    const name = `la-pince-group-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('open failed'));
      };
    });
    const read = await new Promise<{ group: { members: { id: string }[] } }>((resolve) => {
      const request = db.transaction('meta').objectStore('meta').get('read');
      request.onsuccess = () => {
        resolve(request.result as { group: { members: { id: string }[] } });
      };
    });
    const payer = read.group.members[0]?.id ?? '';
    await new Promise((resolve) => {
      const request = db
        .transaction('outbox', 'readwrite')
        .objectStore('outbox')
        .add({
          id: crypto.randomUUID(),
          revisionId: crypto.randomUUID(),
          title: 'Glaces refusées',
          date: '2026-11-19',
          entry: { version: 1, kind: 'expense', payer, lines: [{ member: crypto.randomUUID(), amount: 600 }] },
        });
      request.onsuccess = resolve;
    });
    db.close();
  }, token);
  await page.reload();
  await openTab(page, 'Soldes');
  await expect(page.getByText(/^Ces soldes comptent 2 saisies non envoyées\./)).toBeVisible();

  // The refusal comes from the real server, in the same batch as the expense it writes.
  const answered = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith(`/api/groups/${token}/operations`),
  );
  await context.setOffline(false);
  await wake(page);
  const { results } = (await (await answered).json()) as { results: { status: string; reason?: string }[] };
  expect(results.map((result) => [result.status, result.reason])).toStrictEqual([
    ['written', undefined],
    ['rejected', 'unknown_member'],
  ]);
  await synced(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await openTab(page, 'Dépenses');
  await expect(page.getByRole('link', { name: /Glaces acceptées/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Glaces refusées/ })).toHaveCount(0);

  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(second, token, 'Basile');
  await expect(second.getByRole('link', { name: /Glaces acceptées/ })).toBeVisible();
  await expect(second.getByRole('link', { name: /Glaces refusées/ })).toHaveCount(0);
  await other.close();
});

test('a change made offline overwrites, without notice, one made meanwhile in another browser: the last to reach the server wins', async ({
  page,
  context,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'overwrite');
  const other = await browser.newContext();
  const second = await other.newPage();
  await openAs(page, token, 'Agathe');
  await openAs(second, token, 'Basile');
  const rename = async (on: typeof page, title: string) => {
    await openTab(on, 'Dépenses');
    await on
      .getByRole('link', { name: /^Kebabs/ })
      .first()
      .click();
    await on.getByRole('link', { name: 'Modifier' }).click();
    await fillTitle(on, title);
    await on.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(on.getByRole('heading', { name: title })).toBeVisible();
  };

  await context.setOffline(true);
  await rename(page, 'Kebabs de Agathe');
  await rename(second, 'Kebabs de Basile');
  await synced(second);
  // Written on the server before Agathe's change arrives, as a third browser reads it.
  const observer = await browser.newContext();
  const observed = await observer.newPage();
  await openAs(observed, token, 'Capucine');
  await expect(observed.getByRole('link', { name: /^Kebabs de Basile/ })).toBeVisible();
  await observer.close();
  await context.setOffline(false);
  await wake(page);
  await synced(page);

  await second.reload();
  await expect(second.getByText('Je suis Basile')).toBeVisible();
  await openTab(second, 'Dépenses');
  await expect(second.getByRole('link', { name: /^Kebabs de Agathe/ })).toBeVisible();
  await expect(second.getByRole('link', { name: /^Kebabs de Basile/ })).toHaveCount(0);
  await expect(second.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await other.close();
});

test('two answers to an expense to complete, given from the same version, add up on both phones; a third that takes a dish again is refused', async ({
  page,
  browser,
}, info) => {
  const token = tokenFor(info.project.name, 'answers');
  const before = balancesByName(demoGroup(token));
  const { members } = convertTricount(demoGroup(token));
  const idOf = (name: string) => {
    const member = members.find((candidate) => candidate.name === name);
    if (member === undefined) {
      throw new Error(`${name} is in the demo group`);
    }
    return member.id;
  };
  // Each phone's answer as the app sends it, the screens aside (`completer.spec.ts`): a bar of 45,00 € Basile paid for the three, each answer sent through the API.
  const bar = `e2e-answers-${info.project.name}`;
  const prices = { margherita: 1_490, calzone: 1_250, reine: 1_760 };
  const send = async (revision: string, has: Readonly<Partial<Record<keyof typeof prices, string>>>, start?: string) => {
    const items = Object.entries(prices).map(([id, amount]) => {
      const name = has[id as keyof typeof prices];
      return { id, label: id, amount, members: name === undefined ? [] : [idOf(name)] };
    });
    const operation = {
      id: bar,
      revisionId: `${bar}-${revision}`,
      title: 'Pizzas du port',
      date: '2026-12-08',
      author: idOf('Basile'),
      ...(start !== undefined && { basedOn: { revision: `${bar}-${start}`, as: 'written' } }),
      entry: {
        version: 3,
        kind: 'expense',
        payer: idOf('Basile'),
        total: 4_500,
        participants: ['Agathe', 'Basile', 'Capucine'].map(idOf),
        lines: [],
        items,
      },
    };
    const response = await fetch(`${appUrl()}/api/groups/${token}/operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operations: [operation] }),
    });
    return ((await response.json()) as { results: object[] }).results;
  };

  expect(await send('opened', { margherita: 'Basile' })).toMatchObject([{ status: 'written' }]);
  const context = await browser.newContext();
  const other = await context.newPage();
  for (const [on, name] of [
    [page, 'Agathe'],
    [other, 'Capucine'],
  ] as const) {
    await openAs(on, token, name);
    await synced(on);
    expect(await balances(on)).toStrictEqual(before);
  }

  expect(await send('agathe', { margherita: 'Basile', calzone: 'Agathe' }, 'opened')).toMatchObject([{ status: 'written' }]);
  expect(await send('taken', { margherita: 'Basile', calzone: 'Capucine' }, 'opened')).toMatchObject([
    { status: 'rejected', reason: 'not_added', conflict: { kind: 'item_taken', members: [idOf('Agathe')] } },
  ]);
  expect(await send('capucine', { margherita: 'Basile', reine: 'Capucine' }, 'opened')).toMatchObject([{ status: 'written' }]);

  const added: Readonly<Record<string, number>> = { Agathe: -1_250, Basile: 3_010, Capucine: -1_760 };
  const counted = new Map([...before].map(([name, cents]) => [name, cents + (added[name] ?? 0)]));
  for (const on of [page, other]) {
    await wake(on);
    await expect.poll(() => balances(on)).toStrictEqual(counted);
    await openTab(on, 'Dépenses');
    await expect(on.getByRole('link', { name: /^Pizzas du port/ })).not.toContainText('À compléter');
  }
  await context.close();
});
