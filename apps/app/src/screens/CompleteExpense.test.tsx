import type { Change } from '@la-pince/core';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

// Completing an expense from its detail, up to what the server answers. Tests run at UTC-10, on the 10th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

let tests = 0;
const open = (more: Change[], options: Omit<NonNullable<Parameters<typeof openAsBruno>[2]>, 'more'> = {}) =>
  openAsBruno(`demo-token-of-the-completed-expense-${String((tests += 1))}`.padEnd(40, '0'), '/operations/op-bar', { ...options, more });

const all = ['m1', 'm2', 'm3'];
const bar = (entry: object, fields: Partial<Parameters<typeof change>[0]> = {}) =>
  change({
    id: 'op-bar',
    date: '2026-12-08',
    title: 'Bar',
    author: 'm1',
    entry: { version: 3, kind: 'expense', payer: 'm1', total: 6_000, participants: all, lines: [], ...entry },
    ...fields,
  });
/** Two dishes and what Alice has: the Calzone and the Reine, for `has`. */
const dishes = (has: Readonly<Record<string, readonly string[]>> = {}) => ({
  items: [
    { id: 'i1', label: 'Calzone', amount: 2_000, members: has.calzone ?? [] },
    { id: 'i2', label: 'Reine', amount: 2_000, members: has.reine ?? [] },
  ],
  lines: [{ member: 'm1', amount: 2_000 }],
});
const amounts = (lines: Readonly<Record<string, number>>) => ({ lines: Object.entries(lines).map(([member, amount]) => ({ member, amount })) });

const plain = (element: Element) => spokenText(element).replace(/\s+/g, ' ');
const page = () => plain(document.body);
const refusal = () => screen.queryByRole('alert');
type Opened = Awaited<ReturnType<typeof open>>;
/** The Calzone given to me from « Compléter », saved: the detail follows. */
async function takeCalzone({ user }: Opened) {
  await user.click(screen.getByRole('link', { name: 'Compléter' }));
  await user.click(await screen.findByRole('button', { name: /^Calzone/ }));
  const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
  await user.click(sheet.getByRole('button', { name: 'Bruno (moi)' }));
  await user.click(sheet.getByRole('button', { name: 'OK' }));
  await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await screen.findByRole('link', { name: 'Modifier' });
}
/** The expense as another phone wrote it, on the server and not read here yet. */
const elsewhere = ({ changes }: Opened, entry: object, fields: Partial<Parameters<typeof change>[0]> = {}) => {
  const first = changes.find((one) => one.id === 'op-bar');
  changes.push(bar(entry, { ...fields, ...(first && { createdSeq: first.createdSeq }) }));
};

describe('« Compléter »', () => {
  it('opens the form on the split, « Modifier » on its first step', async () => {
    const { user, location } = await open([bar(dishes())]);
    await user.click(screen.getByRole('link', { name: 'Compléter' }));
    expect(await screen.findByRole('heading', { name: 'Répartition' })).toBeDefined();
    expect(location.history.at(-1)).toMatch(/\/operations\/op-bar\/modifier\?etape=repartition$/);
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.click(await screen.findByRole('link', { name: 'Modifier' }));
    expect(await screen.findByRole('textbox', { name: 'Quoi' })).toBeDefined();
  });

  it('sends the answer with the version it starts from, added to that of another phone', async () => {
    const start = bar(dishes());
    const opened = await open([start]);
    elsewhere(opened, dishes({ reine: ['m3'] }));
    await takeCalzone(opened);
    await waitFor(() => {
      expect(page()).not.toContain('Compléter');
    });
    expect(opened.posted).toMatchObject([{ basedOn: { revision: start.revisionId, as: 'written' } }]);
    expect(page()).toMatch(/Chloé.*20,00 €/);
    expect(refusal()).toBeNull();
  });
});

describe('an answer that could not be added', () => {
  it('is told on the expense as it is now, the dish standing out, until its cross', async () => {
    const opened = await open([bar(dishes())]);
    elsewhere(opened, dishes({ calzone: ['m3'] }));
    await takeCalzone(opened);
    expect(plain(await screen.findByRole('alert'))).toBe('Mes choix ne sont pas enregistrés. Chloé a pris « Calzone » entre-temps.');
    expect(page()).toContain('Il reste 20,00 € à attribuer. Il ne manque que moi.');
    const concerned = screen.getAllByRole('listitem').filter((line) => line.className.includes('concerned'));
    expect(concerned.map(plain)).toStrictEqual([expect.stringMatching(/^Calzone/)]);
    await opened.user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(refusal()).toBeNull();
    expect(screen.getAllByRole('listitem').filter((line) => line.className.includes('concerned'))).toStrictEqual([]);
  });

  it('makes the dishes of who has no amount of their own stand out when their part changed', async () => {
    const opened = await open([bar(dishes())]);
    elsewhere(opened, dishes({ reine: ['m2'] }));
    await takeCalzone(opened);
    expect(plain(await screen.findByRole('alert'))).toContain('Ma part a changé entre-temps.');
    const concerned = screen.getAllByRole('listitem').filter((line) => line.className.includes('concerned'));
    expect(concerned.map(plain)).toStrictEqual([expect.stringMatching(/^Reine/)]);
  });

  it('is told of an expense completed meanwhile, with nothing left to complete', async () => {
    const opened = await open([bar(dishes())]);
    elsewhere(opened, amounts({ m1: 2_000, m2: 2_000, m3: 2_000 }));
    await takeCalzone(opened);
    expect(plain(await screen.findByRole('alert'))).toMatch(/^Mes choix ne sont pas enregistrés\./);
    expect(screen.queryByRole('link', { name: 'Compléter' })).toBeNull();
  });

  it('is told of an expense deleted meanwhile', async () => {
    const opened = await open([bar(dishes())]);
    elsewhere(opened, {}, { deleted: true });
    await takeCalzone(opened);
    expect(plain(await screen.findByRole('alert'))).toContain('Alice a supprimé la dépense entre-temps.');
    await opened.user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Restaurer' }));
  });

  it('says no more once the form is opened again', async () => {
    const opened = await open([bar(dishes())]);
    elsewhere(opened, dishes({ calzone: ['m3'] }));
    await takeCalzone(opened);
    await screen.findByRole('alert');
    await opened.user.click(screen.getByRole('link', { name: 'Compléter' }));
    await opened.user.click(await screen.findByRole('button', { name: 'Revenir à la dépense' }));
    await screen.findByRole('link', { name: 'Compléter' });
    expect(refusal()).toBeNull();
  });

  it('says nothing to who left the expense before the server answered', async () => {
    let answer: () => void = () => undefined;
    const hold = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const opened = await open([bar(dishes())], { hold });
    elsewhere(opened, dishes({ calzone: ['m3'] }));
    await takeCalzone(opened);
    await opened.user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    await act(async () => {
      answer();
      await hold;
    });
    await opened.user.click(await screen.findByRole('link', { name: /^Bar/ }));
    await waitFor(() => {
      expect(page()).toContain('Il reste 20,00 € à attribuer.');
      expect(page()).not.toContain("En attente d'envoi");
    });
    expect(refusal()).toBeNull();
  });

  it('says nothing when it waited for the network', async () => {
    let offline = true;
    let tries = 0;
    const opened = await open([bar(dishes())], {
      down: (_, init) => {
        const lost = offline && init?.method === 'POST';
        tries += lost ? 1 : 0;
        return lost;
      },
    });
    elsewhere(opened, dishes({ calzone: ['m3'] }));
    await takeCalzone(opened);
    await waitFor(() => {
      expect(tries).toBeGreaterThan(0);
    });
    offline = false;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(opened.posted).toHaveLength(1);
      expect(page()).toMatch(/pour Chloé/);
    });
    expect(refusal()).toBeNull();
  });
});

describe('« Partager à 3 » on the detail', () => {
  const rest = () => bar(amounts({ m1: 2_000, m2: 2_000, m3: 1_530 }));

  it('says what each gets and that the expense then counts, shares it and completes the expense', async () => {
    const { user, posted } = await open([rest()]);
    expect(page()).toContain('Il reste 4,70 € à attribuer');
    await user.click(screen.getByRole('button', { name: 'Partager à 3' }));
    const sheet = screen.getByRole('dialog', { name: /Partager 4,70.€ à 3/ });
    expect(plain(sheet)).toContain('1,56 € ou 1,57 € chacun. La dépense sera complète et comptera dans les soldes.');
    await user.click(within(sheet).getByRole('button', { name: 'Partager à 3' }));
    await waitFor(() => {
      expect(posted).toMatchObject([{ basedOn: { as: 'written' }, entry: { version: 2, items: [{ amount: 470, common: true, members: all }] } }]);
    });
    expect(screen.queryByRole('link', { name: 'Compléter' })).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Modifier' }));
    });
  });

  it('changes nothing when the sheet is closed', async () => {
    const { user, posted } = await open([rest()]);
    await user.click(screen.getByRole('button', { name: 'Partager à 3' }));
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posted).toStrictEqual([]);
  });

  it('closes its sheet when someone else takes what was left', async () => {
    const opened = await open([rest()]);
    await opened.user.click(screen.getByRole('button', { name: 'Partager à 3' }));
    elsewhere(opened, amounts({ m1: 2_000, m2: 2_000, m3: 2_000 }));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.queryByRole('link', { name: 'Compléter' })).toBeNull();
  });
});
