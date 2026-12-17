import { type Change, type Operation, operationBatchSchema } from '@la-pince/core';
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { splitOperations } from '../model/group.ts';
import { createApiClient } from '../sync/client.ts';
import { ApiClientContext } from '../sync/context.ts';
import { change, fakeServer } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { renderAt } from '../testing/render.tsx';
import { spokenText } from '../testing/text.ts';
import { EditExpense } from './Forms.tsx';
import { Layout } from './Layout.tsx';
import { directSplit } from './useSplitStep.ts';
import type { GroupView } from './view.ts';

// Tests run at UTC-10, on the 10th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T20:00:00Z') });
  window.history.replaceState(null, '');
});
afterEach(() => {
  vi.useRealTimers();
});

const FORM = '/operations/op-bar/modifier';
const DETAIL = '/operations/op-bar';
const all = ['m1', 'm2', 'm3'];
/** A bar of 60,00 € Alice paid for the three, I am Bruno; `entry` and `fields` over it. */
const bar = (entry: object = {}, fields: Partial<Parameters<typeof change>[0]> = {}) =>
  change({
    id: 'op-bar',
    date: '2026-12-08',
    title: 'Bar',
    author: 'm1',
    entry: { version: 3, kind: 'expense', payer: 'm1', total: 6_000, participants: all, lines: [], ...entry },
    ...fields,
  });
const lines = (amounts: Record<string, number>) => Object.entries(amounts).map(([member, amount]) => ({ member, amount }));
/** Dishes of 60,00 €: Alice's, two left to give, the delivery common to the three. */
const dishes = () =>
  bar({
    items: [
      { id: 'i1', label: 'Reine', amount: 2_000, members: ['m1'] },
      { id: 'i2', label: 'Calzone', amount: 1_900, members: [] },
      { id: 'i3', label: 'Margherita', amount: 1_800, members: [] },
      { id: 'i4', label: 'Livraison', amount: 300, members: all, common: true },
    ],
  });

/** The form of the last version of the expense; `receive` gives it the version another phone sent. */
function openForm(current: Change, path = FORM) {
  const queued: Operation[] = [];
  const client = createApiClient(fakeServer({ token: 'demo', group: testGroup, changes: [] }).fetch);
  const formOf = (version: Change) => {
    const alive = splitOperations([version]).alive;
    const [expense] = alive;
    if (expense === undefined) {
      throw new Error('a live expense');
    }
    const view = {
      ...splitOperations([version]),
      me: 'm2',
      members: testGroup.members,
      nameOf: (id: string) => testGroup.members.find((member) => member.id === id)?.name ?? id,
      photoOf: () => undefined,
      emojiImageOf: () => undefined,
      groupEmoji: [],
      tagTypes: [],
      tags: [],
      outbox: [],
      readAt: 0,
      edit: { online: true, photos: false },
      enqueue: (operation: Operation) => {
        queued.push(...operationBatchSchema.parse({ operations: [operation] }).operations);
        return Promise.resolve({ ok: true });
      },
    } as unknown as GroupView;
    return (
      <ApiClientContext value={client}>
        <Layout title="Week-end" screenBar>
          <EditExpense view={view} expense={expense} />
        </Layout>
      </ApiClientContext>
    );
  };
  const { location, show } = renderAt(path, formOf(current));
  return {
    user: userEvent.setup(),
    location,
    queued,
    receive: (version: Change) => {
      show(formOf(version));
    },
  };
}
const openSplit = async (current: Change) => {
  const form = openForm(current);
  await form.user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
  return form;
};
const save = () => screen.getByRole('button', { name: 'Enregistrer' });
const page = () => spokenText(document.body).replace(/\s+/g, ' ');
const entryOf = (operation: Operation | undefined) => (operation !== undefined && 'entry' in operation ? operation.entry : undefined);
const amountOf = (name: string) => screen.getByRole('textbox', { name: `Montant de ${name}` });

describe('the form of an expense to complete', () => {
  it('says what is missing in place of equal shares, with no way back to them', () => {
    openForm(bar());
    expect(page()).toContain('À compléter : il reste 60,00 € à attribuer.');
    expect(page()).not.toMatch(/chacun/);
    expect(screen.queryByRole('button', { name: 'Remettre à parts égales' })).toBeNull();
  });

  it('saves a corrected title without completing the expense, its emoji left as it was', async () => {
    const { user, queued, location } = openForm(bar());
    await user.type(screen.getByRole('textbox', { name: 'Quoi' }), ' du port');
    await user.click(save());
    await waitFor(() => {
      expect(queued).toHaveLength(1);
    });
    expect(entryOf(queued[0])).toStrictEqual(entryOf(bar()));
    expect(location.history.at(-1)).toBe(DETAIL);
  });

  it('writes no emoji the expense did not have while its title is the same, whatever the row suggests', async () => {
    const { user, queued } = openForm(bar({}, { title: 'Pizza' }));
    // The row suggests a pizza once the emoji are read, none selected.
    await screen.findByRole('button', { name: /pizza/i });
    // A space at the end is no other title: it is saved without it.
    await user.type(screen.getByRole('textbox', { name: 'Quoi' }), ' ');
    const amount = screen.getByRole('textbox', { name: 'Montant' });
    await user.clear(amount);
    await user.type(amount, '70');
    await user.click(save());
    await waitFor(() => {
      expect(queued).toHaveLength(1);
    });
    expect(queued[0]).not.toHaveProperty('emoji');
  });

  it('has no tabs, says who misses under their name and nothing in their field', async () => {
    await openSplit(bar({ lines: lines({ m1: 1_000 }) }));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(page()).toContain('Reste 50,00 € à compléter');
    expect(page().match(/à compléter/g)).toHaveLength(3);
    expect(amountOf('Chloé')).toHaveProperty('placeholder', '');
    expect(screen.getByRole('button', { name: 'Partager à 3' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Retirer le montant de Alice' })).toBeDefined();
  });

  it('gives what is left to the only one who has nothing, then saves it complete', async () => {
    const { user, queued } = await openSplit(bar({ lines: lines({ m1: 1_000, m2: 3_530 }) }));
    await user.click(screen.getByRole('button', { name: 'Donner à Chloé' }));
    expect(amountOf('Chloé')).toHaveProperty('value', '14,70');
    expect(page()).not.toMatch(/à compléter/);
    await user.click(save());
    await waitFor(() => {
      expect(queued).toHaveLength(1);
    });
    expect(entryOf(queued[0])).toMatchObject({ version: 2, total: 6_000 });
  });

  it('offers me to take what is left', async () => {
    const { user } = await openSplit(bar({ lines: lines({ m1: 1_000, m3: 1_000 }) }));
    await user.click(screen.getByRole('button', { name: 'Prendre le reste' }));
    expect(amountOf('Bruno')).toHaveProperty('value', '40,00');
  });

  it('tells amounts above the total, the lines for nobody counted', async () => {
    const { user, queued } = await openSplit(dishes());
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.type(sheet.getByRole('textbox', { name: 'Montant' }), '5');
    await user.click(sheet.getByRole('button', { name: 'OK' }));
    expect(page()).toContain('Dépasse le total de 5,00 €');
    await user.click(save());
    expect(queued).toHaveLength(0);
  });
});

describe('the dishes of an expense to complete', () => {
  it('are taken one by one, the members’ parts folded under them, a dish given standing out', async () => {
    const { user, queued } = await openSplit(dishes());
    expect(page()).toContain('2 plats à attribuer');
    expect(page()).toContain('Part de chacun');
    expect(screen.queryByRole('textbox', { name: 'Montant de Bruno' })).toBeNull();
    const give = async (dish: RegExp, name: string) => {
      await user.click(screen.getByRole('button', { name: dish }));
      const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
      await user.click(sheet.getByRole('button', { name }));
      await user.click(sheet.getByRole('button', { name: 'OK' }));
    };
    await give(/^Calzone/, 'Bruno');
    expect(page()).toContain('1 plat à attribuer');
    const changed = within(screen.getByRole('list', { name: 'Montants à part' }))
      .getAllByRole('listitem')
      .filter((item) => item.dataset.changed === 'true');
    expect(changed).toHaveLength(1);
    await give(/^Margherita/, 'Bruno');
    expect(page()).toContain("À compléter : Chloé n'a rien pris. Donner un plat ou un montant à chacun, ou décocher qui n'a rien pris.");
    expect(page()).not.toContain('Tout est attribué');
    // Above the dishes, in the place of « N plats à attribuer ».
    expect(page().indexOf("Chloé n'a rien pris")).toBeLessThan(page().indexOf('Reine'));
    await give(/^Margherita/, 'Bruno');
    expect(page()).toContain('1 plat à attribuer');
    await give(/^Margherita/, 'Chloé');
    expect(page()).toContain('Tout est attribué');
    await user.click(save());
    await waitFor(() => {
      expect(queued).toHaveLength(1);
    });
    expect(entryOf(queued[0])).toMatchObject({ version: 2, items: [{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }, { id: 'i4', common: true }] });
  });
});

describe('the parts of an expense to complete with a discount', () => {
  it('say what each one has yet, nobody owing anything to who has not taken anything', async () => {
    const promo = { id: 'i5', label: 'Promo', amount: -1_200, members: all };
    const current = entryOf(dishes());
    await openSplit(bar({ items: [...(current?.version === 3 ? (current.items ?? []) : []), promo] }));
    expect(page()).toMatch(/Chloé.*à compléter/);
    expect(page()).not.toMatch(/doit/);
  });
});

describe('the form opened straight on the split', () => {
  const openDirect = (current: Change) => {
    const { href, state } = directSplit(FORM);
    window.history.replaceState(state, '');
    return openForm(current, href);
  };

  it('goes back to the detail by its arrow, the history never going back', async () => {
    const { user, location } = openDirect(dishes());
    expect(page()).toContain('2 plats à attribuer');
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    expect(location.history).toStrictEqual([`${FORM}?etape=repartition`, DETAIL]);
  });

  it('opens the expense’s step by the reminder, in its own place in the history, and the split again from there', async () => {
    const { user, location } = openDirect(bar());
    await user.click(screen.getByRole('button', { name: /^Bar/ }));
    expect(screen.getByRole('textbox', { name: 'Quoi' })).toBeDefined();
    expect(location.history).toStrictEqual([FORM]);
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(amountOf('Chloé')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    expect(await screen.findByRole('textbox', { name: 'Quoi' })).toBeDefined();
  });

  it('saves and opens the detail in its place', async () => {
    const { user, location, queued } = openDirect(bar({ lines: lines({ m1: 1_000 }) }));
    await user.type(amountOf('Bruno'), '20');
    await user.click(save());
    await waitFor(() => {
      expect(location.history).toStrictEqual([DETAIL]);
    });
    expect(entryOf(queued[0])).toMatchObject({ version: 3, lines: lines({ m1: 1_000, m2: 2_000 }) });
  });

  it('shows the expense’s step, as any form, when the address alone says the split’s', () => {
    openForm(bar(), `${FORM}?etape=repartition`);
    expect(screen.getByRole('textbox', { name: 'Quoi' })).toBeDefined();
  });
});

describe('an expense completed by another phone while its form is open', () => {
  it('keeps what was typed, the form staying the same, and the version it opened as its start', async () => {
    const opened = bar({ lines: lines({ m1: 1_000 }) });
    const { user, receive, queued } = await openSplit(opened);
    await user.type(amountOf('Bruno'), '20');
    act(() => {
      receive(bar({ lines: lines({ m1: 1_000, m2: 2_500, m3: 2_500 }) }));
    });
    expect(amountOf('Bruno')).toHaveProperty('value', '20');
    expect(page()).toContain('Reste 30,00 € à compléter');
    await user.click(save());
    await waitFor(() => {
      expect(queued).toHaveLength(1);
    });
    expect(queued[0]).toMatchObject({ basedOn: { revision: opened.revisionId, as: 'written' } });
    expect(entryOf(queued[0])).toMatchObject({ version: 3, lines: lines({ m1: 1_000, m2: 2_000 }) });
  });
});
