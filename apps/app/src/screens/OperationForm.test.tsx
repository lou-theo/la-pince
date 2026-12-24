import { groupResponseSchema } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, testTaggedGroup } from '../testing/group.ts';
import { refuseOutbox } from '../testing/outbox.ts';
import { addEqually, spoken, spokenText } from '../testing/text.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

const token = 'demo-token-of-the-form-tests-0123456789';
const nbsp = ' ';
const euros = (amount: string) => `${amount}${nbsp}€`;
// `getByText` collapses the spaces of the page, no-break ones included, but not those of the text looked for.
const shown = (text: string) => text.replace(/\s+/g, ' ');

const openAsBruno = (path = '', options: Parameters<typeof openGroup>[2] = {}) => openGroup(token, path, options);

const field = (name: string) => screen.getByLabelText(name);
const member = (name: string) => screen.getByRole('button', { name });
const value = (name: string) => (field(name) as HTMLInputElement).value;
const at = (location: { history: readonly string[] }) => location.history.at(-1)?.replace(`/g/${token}`, '');

describe('adding an expense', () => {
  it('opens for me alone, splits it equally between the members chosen, says each share, and opens it once saved', async () => {
    const { user, location, posted } = await openAsBruno();
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    expect(screen.getByRole('heading', { name: 'Nouvelle dépense' })).toBeDefined();
    // The types in the band in place of the title, the current one touched doing nothing.
    const types = within(screen.getByRole('navigation', { name: 'Type' }));
    expect(types.getAllByRole('button').map((type) => [type.textContent, type.getAttribute('aria-current')])).toStrictEqual([
      ['Dépense', 'page'],
      ['Remboursement', null],
      ['Revenu', null],
    ]);
    await user.click(types.getByRole('button', { name: 'Dépense' }));
    expect(at(location)).toBe('/nouvelle-depense');
    // Who I am first, as payer and in the grid, short.
    expect(screen.getByRole('button', { name: 'Payé par Moi' })).toBeDefined();
    expect(screen.getAllByRole('button', { pressed: true }).map((button) => button.getAttribute('aria-label'))).toStrictEqual(['Bruno (moi)']);
    expect(screen.getByText('Pour qui · 1 sur 3')).toBeDefined();
    expect(screen.getByText('aujourd’hui')).toBeDefined();

    await user.type(field('Quoi'), 'Péage');
    await user.type(field('Montant'), '10');
    expect(screen.getByRole('button', { name: 'Ajouter' })).toBeDefined();
    fireEvent.change(field('Quand'), { target: { value: '2026-11-08' } });
    expect(screen.getByText('8 nov.')).toBeDefined();
    await user.click(member('Alice'));
    expect(member('Alice').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: `Ajouter · ${euros('5,00')} chacun` })).toBeDefined();
    await user.click(member('Chloé'));
    expect(screen.getByRole('button', { name: `Ajouter · 3,33 ou ${euros('3,34')}` })).toBeDefined();
    await user.click(member('Chloé'));

    const form = field('Montant').closest('form');
    // Read in the same turn: nothing changes while the phone keeps it, a change made then would be lost.
    fireEvent.click(screen.getByRole('button', { name: addEqually }));
    expect(form?.hasAttribute('inert')).toBe(true);
    expect(await screen.findByRole('heading', { name: 'Péage' })).toBeDefined();
    expect(at(location)).toMatch(/^\/operations\/[0-9a-f-]{36}$/);
    expect(screen.getByText('dim. 8 novembre 2026')).toBeDefined();
    // Recorded by this phone a moment ago.
    expect(screen.getByText(spoken(/^Ajoutée par moi · \S+ \d+ \S+ à \d\d:\d\d$/))).toBeDefined();
    // Sent by the outbox once queued.
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      {
        title: 'Péage',
        date: '2026-11-08',
        author: 'm2',
        entry: {
          kind: 'expense',
          payer: 'm2',
          total: 1_000,
          lines: [
            { member: 'm2', weight: 1 },
            { member: 'm1', weight: 1 },
          ],
        },
      },
    ]);
  });

  it('chooses who paid in a sheet of avatars, a touch picking and closing it, Escape, the backdrop or « OK » leaving it as it was', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    const payerCase = screen.getByRole('button', { name: 'Payé par Moi' });
    expect(payerCase.getAttribute('aria-haspopup')).toBe('dialog');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(payerCase);
    const sheet = screen.getByRole('dialog', { name: 'Payé par' });
    // The order of « Pour qui », who I am first, and the payer alone pressed.
    const cells = within(within(sheet).getByRole('list')).getAllByRole('button');
    expect(cells.map((cell) => [cell.getAttribute('aria-label'), cell.getAttribute('aria-pressed')])).toStrictEqual([
      ['Bruno (moi)', 'true'],
      ['Alice', 'false'],
      ['Chloé', 'false'],
    ]);

    await user.click(within(sheet).getByRole('button', { name: 'Alice' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const chosen = screen.getByRole('button', { name: 'Payé par Alice' });
    expect(document.activeElement).toBe(chosen);
    // Nothing tied to « Pour qui »: who shares the expense stays as it was.
    expect(screen.getAllByRole('button', { pressed: true }).map((button) => button.getAttribute('aria-label'))).toStrictEqual(['Bruno (moi)']);

    // Escape: nothing changes, the focus back on the case.
    await user.click(chosen);
    expect(within(screen.getByRole('dialog', { name: 'Payé par' })).getByRole('button', { name: 'Alice', pressed: true })).toBeDefined();
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('button', { name: 'Chloé' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(chosen);

    // A touch on the backdrop lands on the dialog itself; a press begun inside does not close it.
    await user.click(chosen);
    const again = screen.getByRole('dialog', { name: 'Payé par' });
    fireEvent.pointerDown(within(again).getByRole('heading', { name: 'Payé par' }));
    fireEvent.click(again);
    expect(screen.getByRole('dialog', { name: 'Payé par' })).toBeDefined();
    fireEvent.pointerDown(again);
    fireEvent.click(again);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(chosen);

    await user.click(chosen);
    await user.click(within(screen.getByRole('dialog', { name: 'Payé par' })).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Payé par Alice' })).toBeDefined();

    await user.type(field('Quoi'), 'Pain');
    await user.type(field('Montant'), '3');
    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(await screen.findByRole('heading', { name: 'Pain' })).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ entry: { payer: 'm1', total: 300, lines: [{ member: 'm2', weight: 1 }] } }]);
  });

  it('greys its button while something is missing, and tells what at the first touch', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    expect(screen.getByRole('button', { name: addEqually }).getAttribute('aria-disabled')).toBe('true');
    await user.click(member('Bruno (moi)'));
    expect(screen.getByText('Pour qui · 0 sur 3')).toBeDefined();
    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(screen.getByText('Donne un titre.')).toBeDefined();
    expect(screen.getByText('Indique le montant.')).toBeDefined();
    expect(screen.getByText('Choisis au moins un membre.')).toBeDefined();
    expect(field('Quoi').getAttribute('aria-invalid')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    expect(screen.getByText('Pour qui · 3 sur 3')).toBeDefined();
    expect(screen.queryByText('Choisis au moins un membre.')).toBeNull();
    await user.type(field('Quoi'), 'Péage');
    await user.type(field('Montant'), '9');
    expect(screen.getByRole('button', { name: `Ajouter · ${euros('3,00')} chacun` }).getAttribute('aria-disabled')).toBe('false');
    expect(posted).toStrictEqual([]);
    expect(at(location)).toBe('/nouvelle-depense');
  });

  it('precises the split in amounts on a second step, typed amounts fixed and the others computed, the way back keeping what was typed', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Restaurant');
    await user.type(field('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(at(location)).toBe('/nouvelle-depense?etape=repartition');
    expect(screen.getByRole('heading', { name: 'Répartition' })).toBeDefined();
    expect(screen.getByRole('tab', { name: 'En montants' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText("À parts égales pour l'instant")).toBeDefined();
    // Each line empty, its share computed as a placeholder, to the cent that is saved.
    const placeholders = () =>
      ['Montant de Alice', 'Montant de Bruno (moi)', 'Montant de Chloé'].map((name) => field(name).getAttribute('placeholder'));
    expect(placeholders().toSorted()).toStrictEqual(['3,33', '3,33', '3,34']);
    expect(['Alice', 'Bruno (moi)', 'Chloé'].map((name) => value(`Montant de ${name}`))).toStrictEqual(['', '', '']);

    await user.type(field('Montant de Alice'), '4');
    expect(screen.getByText(shown(`Reste ${euros('6,00')} à 2`))).toBeDefined();
    expect(placeholders().slice(1)).toStrictEqual(['3,00', '3,00']);
    expect(screen.getByRole('button', { name: 'Revenir au partage pour Alice' })).toBeDefined();

    // Back to the expense: what was typed stays, the first step adding in equal shares whatever the second holds.
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    expect(at(location)).toBe('/nouvelle-depense');
    expect(value('Quoi')).toBe('Restaurant');
    expect(screen.getByRole('button', { name: `Ajouter · 3,33 ou ${euros('3,34')}` })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(value('Montant de Alice')).toBe('4');

    // Over the total: said, and the button greyed.
    await user.clear(field('Montant de Alice'));
    await user.type(field('Montant de Alice'), '12');
    expect(screen.getByText(shown(`Dépasse le total de ${euros('2,00')}`))).toBeDefined();
    expect(screen.getByRole('button', { name: 'Ajouter' }).getAttribute('aria-disabled')).toBe('true');
    await user.clear(field('Montant de Alice'));
    await user.type(field('Montant de Alice'), '4');

    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await user.click(screen.getByRole('button', { name: 'Partager à parts égales' }));
    expect(await screen.findByRole('heading', { name: 'Restaurant' })).toBeDefined();
    // The detail took the place of the form: going back from it does not open the form again.
    expect(location.history.map((entry) => entry.replace(`/g/${token}`, ''))).toStrictEqual([expect.stringMatching(/^\/operations\/[0-9a-f-]{36}$/)]);
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      {
        entry: {
          payer: 'm2',
          total: 1_000,
          lines: [
            { member: 'm1', amount: 400 },
            { member: 'm2', weight: 1 },
            { member: 'm3', weight: 1 },
          ],
        },
      },
    ]);
  });

  it('precises the split in shares, a minus that stops at one share and each amount beside', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Courses');
    await user.type(field('Montant'), '90');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('tab', { name: 'En parts' }));
    expect(screen.getByText('3 parts')).toBeDefined();
    expect(screen.getByText(shown(`${euros('30,00')} la part`))).toBeDefined();
    expect(screen.getByRole('button', { name: 'Une part de moins pour Alice' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Une part de plus pour Bruno (moi)' }));
    expect(value('Nombre de parts de Bruno (moi)')).toBe('2');
    expect(screen.getByText('4 parts')).toBeDefined();
    expect(screen.getByText(shown(`${euros('22,50')} la part`))).toBeDefined();
    expect(screen.getByLabelText('Part de Bruno (moi)').textContent).toBe('45,00');
    expect(screen.getByLabelText('Part de Alice').textContent).toBe('22,50');

    // The amounts tab keeps its own values; only the active one is saved.
    await user.click(screen.getByRole('tab', { name: 'En montants' }));
    await user.type(field('Montant de Alice'), '50');
    await user.click(screen.getByRole('tab', { name: 'En parts' }));
    expect(value('Nombre de parts de Bruno (moi)')).toBe('2');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByRole('heading', { name: 'Courses' })).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      {
        entry: {
          total: 9_000,
          lines: [
            { member: 'm2', weight: 2 },
            { member: 'm1', weight: 1 },
            { member: 'm3', weight: 1 },
          ],
        },
      },
    ]);
  });

  it('keeps an amount left to nobody or a share of 0 from being saved, and takes an error of the expense back to its step', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Bar');
    await user.type(field('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.type(field('Montant de Alice'), '5');
    await user.type(field('Montant de Bruno (moi)'), '3');
    await user.type(field('Montant de Chloé'), '1');
    expect(shown(screen.getByText(shown(euros('1,00'))).closest('p')?.textContent ?? '')).toBe(shown(`Il reste ${euros('1,00')} à attribuer`));
    // Asked, the button not greyed; the form as it was once the question is closed.
    expect(screen.getByRole('button', { name: 'Ajouter' }).getAttribute('aria-disabled')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Corriger les montants' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(at(location)).toBe('/nouvelle-depense?etape=repartition');
    expect(value('Montant de Chloé')).toBe('1');

    // Released, Chloé's line takes what is left; typed amounts making the total leave her 0.
    await user.click(screen.getByRole('button', { name: 'Revenir au partage pour Chloé' }));
    expect(field('Montant de Chloé').getAttribute('placeholder')).toBe('2,00');
    await user.clear(field('Montant de Bruno (moi)'));
    await user.type(field('Montant de Bruno (moi)'), '5');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(field('Montant de Chloé').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Part à 0,00 €.')).toBeDefined();

    // No title, found on the split's step: the expense's step, its message, the focus on its field, the split kept.
    await user.clear(field('Montant de Bruno (moi)'));
    await user.type(field('Montant de Bruno (moi)'), '3');
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.clear(field('Quoi'));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(field('Quoi'));
    });
    expect(at(location)).toBe('/nouvelle-depense');
    expect(screen.getByText('Donne un titre.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(['Alice', 'Bruno (moi)'].map((name) => value(`Montant de ${name}`))).toStrictEqual(['5', '3']);
    expect(posted).toStrictEqual([]);
  });

  it('adds in equal shares from the first step whatever the second one holds, which an addition refused leaves as it was', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.type(field('Montant de Alice'), '4');
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.type(sheet.getByLabelText('Montant'), '2,50');
    await user.click(sheet.getByRole('button', { name: 'Chloé' }));
    await user.click(sheet.getByRole('button', { name: 'OK' }));
    // The phone's back, as the arrow.
    window.history.back();
    // Refused without a title: nothing of the split's step is lost.
    await user.click(await screen.findByRole('button', { name: `Ajouter · 3,33 ou ${euros('3,34')}` }));
    expect(screen.getByText('Donne un titre.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(value('Montant de Alice')).toBe('4');
    expect(screen.getByRole('list', { name: 'Montants à part' }).textContent).toContain('2,50');
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    expect(at(location)).toBe('/nouvelle-depense');

    await user.type(field('Quoi'), 'Bar');
    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(await screen.findByRole('heading', { name: 'Bar' })).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    const [sent] = posted;
    expect(sent !== undefined && 'entry' in sent ? sent.entry : undefined).toStrictEqual({
      version: 1,
      kind: 'expense',
      payer: 'm2',
      total: 1_000,
      lines: [
        { member: 'm2', weight: 1 },
        { member: 'm1', weight: 1 },
        { member: 'm3', weight: 1 },
      ],
    });
  });

  it('keeps the split of the second step when the phone could not keep the expense added from the first one', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Bar');
    await user.type(field('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.type(field('Montant de Alice'), '4');
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    refuseOutbox();
    await user.click(await screen.findByRole('button', { name: addEqually }));
    expect((await screen.findByRole('alert')).textContent).toContain("Ce téléphone n'a pas pu garder la saisie");
    expect(at(location)).toBe('/nouvelle-depense');
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(value('Montant de Alice')).toBe('4');
    expect(posted).toStrictEqual([]);
  });

  it('tells the errors of the whole form sent back to the first step, then those of its equal shares once corrected there', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Bar');
    await user.type(field('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.type(field('Montant de Alice'), '4');
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.clear(field('Quoi'));
    await user.clear(field('Montant'));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(await screen.findByText('Donne un titre.')).toBeDefined();
    await user.type(field('Quoi'), 'Bar');
    await waitFor(() => {
      expect(screen.queryByText('Donne un titre.')).toBeNull();
    });
    // Equal shares need the amount, left empty with some amounts typed.
    expect(field('Montant').getAttribute('aria-invalid')).toBe('true');
  });

  it('greys « Modifier la répartition » under two members, the button then only saying « Ajouter »', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    expect(screen.getByRole('button', { name: 'Modifier la répartition' }).hasAttribute('disabled')).toBe(true);
    await user.type(field('Montant'), '10');
    expect(screen.getByRole('button', { name: 'Ajouter' })).toBeDefined();
    await user.click(member('Alice'));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.type(field('Montant de Alice'), '4');
    // The browser's back, or a phone's gesture, as the arrow.
    window.history.back();
    expect(await screen.findByRole('button', { name: `Ajouter · ${euros('5,00')} chacun` })).toBeDefined();
  });

  it('opens on the expense’s step when reloaded on the split’s', async () => {
    const { location } = await openAsBruno('/nouvelle-depense?etape=repartition');
    expect(screen.getByRole('heading', { name: 'Nouvelle dépense' })).toBeDefined();
    await waitFor(() => {
      expect(at(location)).toBe('/nouvelle-depense');
    });
    expect(location.history).toHaveLength(1);
  });

  it('goes back to the form’s entry when reloaded on the split’s step it led to, keeping the history free of a second form', async () => {
    window.history.replaceState({ splitFrom: '/nouvelle-depense' }, '');
    try {
      const { location } = await openAsBruno('/nouvelle-depense?etape=repartition');
      expect(screen.getByRole('heading', { name: 'Nouvelle dépense' })).toBeDefined();
      // The browser's back, which the memory location of the tests cannot take from its only entry: the address is not replaced.
      expect(location.history.map((entry) => entry.replace(`/g/${token}`, ''))).toStrictEqual(['/nouvelle-depense?etape=repartition']);
    } finally {
      window.history.replaceState(null, '');
    }
  });

  it('opens the split’s step reached again by the way forward on its amounts, saved as they are shown', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Taxi');
    await user.type(field('Montant'), '10');
    await user.click(member('Alice'));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.type(field('Montant de Alice'), '4');
    window.history.back();
    await screen.findByRole('button', { name: addEqually });
    location.navigate(`/g/${token}/nouvelle-depense?etape=repartition`);
    expect(await screen.findByRole('tab', { name: 'En montants', selected: true })).toBeDefined();
    expect(value('Montant de Alice')).toBe('4');
    await user.clear(field('Montant de Alice'));
    await user.type(field('Montant de Alice'), '7');
    expect(field('Montant de Bruno (moi)').getAttribute('placeholder')).toBe('3,00');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await user.click(screen.getByRole('button', { name: 'Prendre le reste' }));
    expect(await screen.findByRole('heading', { name: 'Taxi' })).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      {
        entry: {
          total: 1_000,
          lines: [
            { member: 'm1', amount: 700 },
            { member: 'm2', weight: 1 },
          ],
        },
      },
    ]);
  });

  it('leaves a total in error out of the reminder of the split’s step, instead of the sum of the lines', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Montant'), '12,345');
    await user.click(member('Alice'));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.type(field('Montant de Alice'), '4');
    expect(screen.getByRole('button', { name: /^Sans titre/ }).textContent).not.toContain('€');
  });

  it('opens from every screen of the menu, and closes back to it, its type changed or not', async () => {
    const { user, location } = await openAsBruno('/soldes');
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    expect(at(location)).toBe('/nouvelle-depense');
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(at(location)).toBe('/soldes');

    await user.click(screen.getByRole('link', { name: 'Stats' }));
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.click(within(screen.getByRole('navigation', { name: 'Type' })).getByRole('button', { name: 'Remboursement' }));
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(at(location)).toBe('/statistiques');
  });

  it('asks before closing what was typed, and closes at once otherwise', async () => {
    const { user, location } = await openAsBruno();
    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(at(location)).toBe('/');

    await user.click(screen.getByRole('link', { name: 'Ajouter une dépense' }));
    await user.type(field('Quoi'), 'Péage');
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.getByRole('dialog', { name: 'Abandonner cette saisie ?' }).textContent).toContain('Ce qui est écrit sera perdu.');
    await user.click(screen.getByRole('button', { name: 'Continuer la saisie' }));
    expect(value('Quoi')).toBe('Péage');
    expect(at(location)).toBe('/nouvelle-depense');
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    await user.click(screen.getByRole('button', { name: 'Abandonner' }));
    expect(at(location)).toBe('/');
    expect(screen.queryByText('Péage')).toBeNull();
  });

  it('saves without network: the expense shows at once, marked pending and counted in the balances, then leaves when the server answers', async () => {
    let offline = false;
    const { user, posted } = await openAsBruno('/nouvelle-depense', { down: () => offline });
    offline = true;
    await user.type(field('Quoi'), 'Péage');
    await user.type(field('Montant'), '10');
    await user.click(member('Alice'));
    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(await screen.findByRole('heading', { name: 'Péage' })).toBeDefined();
    expect(screen.getByText("En attente d'envoi")).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    expect(within(screen.getByRole('link', { name: /Péage/ })).getByText("En attente d'envoi")).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    // Alice paid 45,00 € with 20,00 € on Bruno, who paid 10,00 € split with Alice: 10,00 - 20,00 - 5,00.
    expect(screen.getByRole('link', { name: `Bruno (moi), doit, ${euros('15,00')}` })).toBeDefined();
    expect(screen.getByText('Ces soldes comptent 1 saisie non envoyée.')).toBeDefined();
    expect(posted).toHaveLength(0);

    // A second revision of the same expense counts once.
    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    await user.click(screen.getByRole('link', { name: /Péage/ }));
    await user.click(screen.getByRole('link', { name: 'Modifier' }));
    await user.type(field('Quoi'), ' A7');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByRole('heading', { name: 'Péage A7' })).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Retour aux dépenses' }));
    await user.click(screen.getByRole('link', { name: 'Soldes' }));
    expect(screen.getByText(/^Ces soldes comptent 1 saisie non envoyée/)).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    await user.click(screen.getByRole('link', { name: /Courses/ }));
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    await user.click(await screen.findByRole('link', { name: 'Soldes' }));
    expect(screen.getByText('Ces soldes comptent 2 saisies non envoyées.')).toBeDefined();
    // A wake that cannot reach the server says so, with the promise about what waits.
    window.dispatchEvent(new Event('online'));
    expect((await screen.findByRole('status')).textContent).toBe('Hors ligne : mes saisies partiront au retour du réseau.Réessayer');

    offline = false;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(screen.queryByText(/^Ces soldes comptent/)).toBeNull();
    });
    // Sent in the order entered, both revisions of the toll included.
    expect(posted).toMatchObject([{ title: 'Péage' }, { title: 'Péage A7' }, { title: 'Courses', deleted: true }]);
    expect(posted[1]).not.toHaveProperty('deleted');
  });
});

describe('modifying and deleting', () => {
  it('opens an imported expense of equal shares to the cent as an equal split', async () => {
    const { user } = await openAsBruno('/operations/op-equal/modifier', {
      more: [
        change({
          id: 'op-equal',
          date: '2026-11-07',
          title: 'Pizzas',
          payer: 'm2',
          lines: [
            ['m1', 1_500],
            ['m2', 1_500],
          ],
        }),
      ],
    });
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(field('Montant de Alice').getAttribute('placeholder')).toBe('15,00');
  });

  it('opens an expense of amounts that are not equal shares with its split customized, and saves the change as a new revision', async () => {
    const { user, posted } = await openAsBruno('/operations/op-shopping');
    await user.click(screen.getByRole('link', { name: 'Modifier' }));
    expect(screen.getByRole('heading', { name: 'Modifier la dépense' })).toBeDefined();
    expect(screen.queryByRole('navigation', { name: 'Type' })).toBeNull();
    expect(value('Montant')).toBe('45,00');
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(screen.getByText('Les montants font le total')).toBeDefined();
    expect(value('Montant de Alice')).toBe('10,00');
    // The band says « Enregistrer » on the split's step of a saved expense.
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.clear(field('Quoi'));
    await user.type(field('Quoi'), 'Courses du samedi');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByRole('heading', { name: 'Courses du samedi' })).toBeDefined();
    // Every share saved as it was, sent once the store has queued it.
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      {
        id: 'op-shopping',
        title: 'Courses du samedi',
        author: 'm2',
        entry: {
          payer: 'm1',
          lines: [
            { member: 'm1', amount: 1_000 },
            { member: 'm2', amount: 2_000 },
            { member: 'm3', amount: 1_500 },
          ],
        },
      },
    ]);
  });

  it('says what a new total leaves to nobody, « Modifier la répartition » in the place of « Enregistrer »', async () => {
    const { user, location, posted } = await openAsBruno('/operations/op-shopping/modifier');
    // Every amount typed: a new total leaves a part of it to nobody.
    await user.clear(field('Montant'));
    await user.type(field('Montant'), '50');
    expect(screen.getByText(shown(`Il reste ${euros('5,00')} à attribuer`))).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const question = within(screen.getByRole('dialog', { name: `Il reste ${euros('5,00')} à attribuer` }));
    expect(question.getByRole('button', { name: 'Partager à 3 et enregistrer' })).toBeDefined();
    await user.click(question.getByRole('button', { name: 'Corriger les montants' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(at(location)).toBe('/operations/op-shopping/modifier?etape=repartition');
    expect(shown(screen.getByText(shown(euros('5,00'))).closest('p')?.textContent ?? '')).toBe(shown(`Il reste ${euros('5,00')} à attribuer`));
    expect(posted).toStrictEqual([]);
  });

  it('goes back to equal shares from what a new total leaves', async () => {
    const { user, posted } = await openAsBruno('/operations/op-shopping/modifier');
    await user.clear(field('Montant'));
    await user.type(field('Montant'), '50');
    await user.click(screen.getByRole('button', { name: 'Remettre à parts égales' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ entry: { total: 5_000, lines: ['m1', 'm2', 'm3'].map((id) => ({ member: id, weight: 1 })) } }]);
  });

  it('says that typed amounts exceed a lower total, corrected on the split’s step', async () => {
    const { user, location, posted } = await openAsBruno('/operations/op-shopping/modifier');
    await user.clear(field('Montant'));
    await user.type(field('Montant'), '40');
    expect(screen.getByText(shown(`Dépasse le total de ${euros('5,00')}`))).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(at(location)).toBe('/operations/op-shopping/modifier?etape=repartition');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(shown(`Dépasse le total de ${euros('5,00')}`))).toBeDefined();
    await waitFor(() => {
      expect(document.activeElement?.matches('fieldset[aria-describedby], [aria-invalid="true"]')).toBe(true);
    });
    expect(posted).toStrictEqual([]);
  });
});

describe('separate amounts and shares with decimals', () => {
  /** The split's step of `total` for the three members. */
  const splitOfThree = async (total: string, path = '/nouvelle-depense') => {
    const opened = await openAsBruno(path);
    await opened.user.type(field('Quoi'), 'Resto');
    await opened.user.type(field('Montant'), total);
    await opened.user.click(screen.getByRole('button', { name: 'Tous' }));
    await opened.user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    return opened;
  };

  it('adds a separate amount in a sheet, « OK » greyed until an amount reads, Enter validating the sheet and not the expense', async () => {
    const { user, location, posted } = await splitOfThree('90');
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    const ok = sheet.getByRole('button', { name: 'OK' });
    expect(ok.getAttribute('aria-disabled')).toBe('true');
    // An amount to pay at first; who shares it: the members checked, nobody at first.
    expect(sheet.getByRole('button', { name: 'À payer' }).getAttribute('aria-pressed')).toBe('true');
    expect(
      within(sheet.getByRole('list'))
        .getAllByRole('button', { pressed: false })
        .map((cell) => cell.getAttribute('aria-label')),
    ).toStrictEqual(['Bruno (moi)', 'Alice', 'Chloé']);
    expect(sheet.getByText('Pour qui · 0')).toBeDefined();
    await user.type(sheet.getByLabelText('Quoi (facultatif)'), 'Vin');
    await user.type(sheet.getByLabelText('Montant'), '28,');
    expect(sheet.getByText('Montant illisible : écris par exemple 12,50.')).toBeDefined();
    await user.type(sheet.getByLabelText('Montant'), '00');
    await user.click(sheet.getByRole('button', { name: 'Tous' }));
    await user.click(sheet.getByRole('button', { name: 'Chloé' }));
    expect(sheet.getByText('Pour qui · 2')).toBeDefined();
    expect(sheet.getByText(shown(`${euros('14,00')} chacun`))).toBeDefined();
    expect(ok.getAttribute('aria-disabled')).toBe('false');
    await user.type(sheet.getByLabelText('Montant'), '{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(at(location)).toBe('/nouvelle-depense?etape=repartition');
    expect(posted).toStrictEqual([]);

    const items = within(screen.getByRole('list', { name: 'Montants à part' }));
    expect(spokenText(items.getByRole('button', { name: /^Vin/ }))).toMatch(/^Vin 14,00\s€ chacun28,00$/);
    // 62,00 left to the three, each line's whole share beside it.
    expect(screen.getByText(shown(`Reste ${euros('62,00')} à 3`))).toBeDefined();
    expect(field('Montant de Alice').getAttribute('placeholder')).toBe('');
    expect(screen.getByLabelText('Part de Chloé').textContent).toMatch(/^20,6[67]$/);
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      {
        title: 'Resto',
        entry: {
          version: 2,
          total: 9_000,
          lines: [
            { member: 'm2', weightHundredths: 100 },
            { member: 'm1', weightHundredths: 100 },
            { member: 'm3', weightHundredths: 100 },
          ],
          items: [{ label: 'Vin', amount: 2_800, members: ['m2', 'm1'] }],
        },
      },
    ]);
  });

  it('opens a separate amount again by a touch, Escape leaving it as it was, and takes it away by its cross', async () => {
    const { user } = await splitOfThree('90');
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    let sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.type(sheet.getByLabelText('Montant'), '12');
    await user.type(sheet.getByLabelText('Description (facultatif)'), 'Pression');
    await user.click(sheet.getByRole('button', { name: 'Alice' }));
    await user.click(sheet.getByRole('button', { name: 'OK' }));
    const line = screen.getByRole('button', { name: /^Sans nom/ });
    // Without a label, « Sans nom » stays, the description under it.
    expect(spokenText(line)).toMatch(/^Sans nom Pression/);
    await user.click(line);
    sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    expect(sheet.getByLabelText<HTMLInputElement>('Montant').value).toBe('12');
    expect(sheet.getByLabelText<HTMLInputElement>('Description (facultatif)').value).toBe('Pression');
    expect(sheet.getByRole('button', { name: 'Alice' }).getAttribute('aria-pressed')).toBe('true');
    await user.clear(sheet.getByLabelText('Montant'));
    await user.type(sheet.getByLabelText('Montant'), '50');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(line);
    expect(line.textContent).toContain('12,00');
    await user.click(screen.getByRole('button', { name: 'Retirer le montant à part Sans nom' }));
    expect(screen.queryByRole('list', { name: 'Montants à part' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Montant à part ou remise' }));
  });

  it('shares what every typed amount leaves to nobody with « Partager à 3 »', async () => {
    const { user, posted } = await splitOfThree('50');
    await user.type(field('Montant de Alice'), '10');
    await user.type(field('Montant de Bruno (moi)'), '15');
    await user.type(field('Montant de Chloé'), '20');
    expect(shown(screen.getByText(shown(euros('5,00'))).closest('p')?.textContent ?? '')).toBe(shown(`Il reste ${euros('5,00')} à attribuer`));
    await user.click(screen.getByRole('button', { name: 'Partager à 3' }));
    expect(screen.getByText('Chacun son montant')).toBeDefined();
    expect(screen.getByRole('button', { name: /^Sans nom/ }).textContent).toContain('5,00');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ entry: { version: 2, total: 5_000, items: [{ amount: 500, members: ['m2', 'm1', 'm3'] }] } }]);
  });

  it('keeps a separate amount left without anyone, to assign or to leave for someone to take', async () => {
    const { user, location, posted } = await splitOfThree('40');
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.type(sheet.getByLabelText('Montant'), '12');
    await user.click(sheet.getByRole('button', { name: 'Chloé' }));
    await user.click(sheet.getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.click(member('Chloé'));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(screen.getByText('1 plat à attribuer')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Il reste 1 plat à attribuer' })).getByRole('button', { name: 'Continuer la répartition' }),
    );
    expect(at(location)).toBe('/nouvelle-depense?etape=repartition');
    expect(screen.getByText('à attribuer')).toBeDefined();
    expect(posted).toStrictEqual([]);
  });

  it('types a number of shares with decimals between the minus and the plus, two decimals at most', async () => {
    const { user, posted } = await splitOfThree('90');
    await user.click(screen.getByRole('tab', { name: 'En parts' }));
    await user.clear(field('Nombre de parts de Chloé'));
    await user.type(field('Nombre de parts de Chloé'), '1,5');
    expect(screen.getByText('3,5 parts')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Une part de plus pour Chloé' }));
    expect(value('Nombre de parts de Chloé')).toBe('2,5');
    await user.click(screen.getByRole('button', { name: 'Une part de moins pour Chloé' }));
    await user.click(screen.getByRole('button', { name: 'Une part de moins pour Chloé' }));
    expect(value('Nombre de parts de Chloé')).toBe('1');
    await user.clear(field('Nombre de parts de Alice'));
    await user.type(field('Nombre de parts de Alice'), '1,333');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(screen.getByText('Nombre de parts illisible : deux chiffres après la virgule au plus.')).toBeDefined();
    await waitFor(() => {
      expect(document.activeElement).toBe(field('Nombre de parts de Alice'));
    });
    await user.clear(field('Nombre de parts de Alice'));
    await user.type(field('Nombre de parts de Alice'), '0,5');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      {
        entry: {
          version: 2,
          lines: [
            { member: 'm2', weightHundredths: 100 },
            { member: 'm1', weightHundredths: 50 },
            { member: 'm3', weightHundredths: 100 },
          ],
        },
      },
    ]);
  });

  it('opens an expense in version 2 with a single payer, saved unchanged as the same entry', async () => {
    const entry = {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      total: 9_001,
      lines: [
        { member: 'm1', weightHundredths: 150 },
        { member: 'm2', weightHundredths: 100 },
        { member: 'm3', weightHundredths: 100 },
      ],
      items: [{ label: 'Vin', amount: 2_400, members: ['m1', 'm3'] }],
    };
    const { user, posted } = await openAsBruno('/operations/op-v2/modifier', {
      more: [change({ id: 'op-v2', date: '2026-11-07', title: 'Dîner', entry })],
    });
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(screen.getByRole('tab', { name: 'En parts', selected: true })).toBeDefined();
    expect(value('Nombre de parts de Alice')).toBe('1,5');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ id: 'op-v2', entry }]);
  });

  it('opens a discount written by another phone, the share it outweighs below zero, and saves it back unchanged', async () => {
    // 30,00 € for the three, a promo code of 15,00 € for Chloé alone: 15,00 € paid, her share -5,00 €.
    const entry = {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      total: 3_000,
      lines: ['m1', 'm2', 'm3'].map((id) => ({ member: id, weightHundredths: 100 })),
      items: [{ label: 'Code promo', amount: -1_500, members: ['m3'] }],
    };
    const { user, posted } = await openAsBruno('/operations/op-promo/modifier', {
      more: [change({ id: 'op-promo', date: '2026-11-07', title: 'Pizzas', entry })],
    });
    expect(value('Montant')).toBe('30,00');
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(screen.getByRole('button', { name: /^Code promo .* remise /u })).toBeDefined();
    expect(screen.getByLabelText('Part de Chloé').textContent).toBe('\u22125,00');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ id: 'op-promo', entry }]);
  });

  it('adds a discount by the switch of the sheet, for every member checked at first, in the accent colour and saved below zero', async () => {
    const { user, posted } = await splitOfThree('30');
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    const dialog = screen.getByRole('dialog', { name: 'Montant à part' });
    const sheet = within(dialog);
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    // Titled after the switch, the three checked chosen until a member is touched.
    expect(screen.getByRole('dialog', { name: 'Remise' })).toBe(dialog);
    expect(sheet.getByRole('button', { name: 'Remise' }).getAttribute('aria-pressed')).toBe('true');
    expect(sheet.getByText('Pour qui · 3')).toBeDefined();
    expect(sheet.getByText(/le reste se partage comme si elle n'existait pas/)).toBeDefined();
    await user.type(sheet.getByLabelText('Quoi (facultatif)'), 'Code promo');
    await user.type(sheet.getByLabelText('Description (facultatif)'), 'Bienvenue');
    // A cent for three rounds each part to 0: nothing said rather than « 0,00 € de moins chacun ».
    await user.type(sheet.getByLabelText('Montant'), '0,01');
    expect(sheet.queryByText(/de moins/)).toBeNull();
    await user.clear(sheet.getByLabelText('Montant'));
    await user.type(sheet.getByLabelText('Montant'), '9');
    expect(sheet.getByText(shown(`${euros('3,00')} de moins chacun`))).toBeDefined();
    // Back to an amount to pay, untouched: for nobody again.
    await user.click(sheet.getByRole('button', { name: 'À payer' }));
    expect(sheet.getByText('Pour qui · 0')).toBeDefined();
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    // A single member: who gets it rather than « chacun ». « Effacer » leaves me as I am.
    await user.click(sheet.getByRole('button', { name: 'Effacer' }));
    expect(sheet.getByText('Pour qui · 1')).toBeDefined();
    await user.click(sheet.getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(sheet.getByRole('button', { name: 'Chloé' }));
    expect(sheet.getByText(shown(`${euros('9,00')} de moins pour Chloé`))).toBeDefined();
    await user.click(sheet.getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(sheet.getByRole('button', { name: 'Chloé' }));
    expect(sheet.getByText(shown(`${euros('9,00')} de moins pour moi`))).toBeDefined();
    // Switched now, the members chosen by hand stay.
    await user.click(sheet.getByRole('button', { name: 'À payer' }));
    expect(sheet.getByText('Pour qui · 1')).toBeDefined();
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    // The switch keeps what was typed, the description too.
    expect(sheet.getByLabelText<HTMLInputElement>('Description (facultatif)').value).toBe('Bienvenue');
    await user.click(sheet.getByRole('button', { name: 'OK' }));

    const line = screen.getByRole('button', { name: /^Code promo/ });
    expect(shown(spokenText(line))).toBe(shown(`Code promo Bienvenue${euros('9,00')} de moins pour moi remise9,00`));
    expect(line.querySelector('[data-discount="true"]')?.textContent).toBe('9,00');
    // What was paid, under the total.
    expect(screen.getByText(shown(`${euros('21,00')} payés`))).toBeDefined();
    expect(screen.getByLabelText('Part de Bruno (moi)').textContent).toBe('1,00');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([
      { entry: { version: 2, total: 3_000, items: [{ label: 'Code promo', description: 'Bienvenue', amount: -900, members: ['m2'] }] } },
    ]);
  });

  it('keeps a discount opened again for its own members, even none, whatever the switch', async () => {
    const { user } = await splitOfThree('30');
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    let sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    await user.type(sheet.getByLabelText('Montant'), '6');
    await user.click(sheet.getByRole('button', { name: 'Effacer' }));
    await user.click(sheet.getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(sheet.getByRole('button', { name: 'Chloé' }));
    await user.click(sheet.getByRole('button', { name: 'OK' }));
    // Chloé unchecked on the expense's step: the discount is left for nobody.
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.click(member('Chloé'));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('button', { name: /^Sans nom/ }));
    sheet = within(screen.getByRole('dialog', { name: 'Remise' }));
    await user.click(sheet.getByRole('button', { name: 'À payer' }));
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    expect(sheet.getByText('Pour qui · 0')).toBeDefined();
    expect(sheet.getByRole('button', { name: 'OK' }).getAttribute('aria-disabled')).toBe('false');
  });

  it('refuses in the sheet a discount that reaches the amount, and on the split’s step discounts that come to reach it', async () => {
    const { user, location, posted } = await splitOfThree('30');
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    let sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    await user.type(sheet.getByLabelText('Montant'), '30');
    expect(
      sheet.getByText(shown(`Les remises atteignent le montant de la dépense (${euros('30,00')}) : il ne resterait rien à payer.`)),
    ).toBeDefined();
    expect(sheet.getByRole('button', { name: 'OK' }).getAttribute('aria-disabled')).toBe('true');
    await user.clear(sheet.getByLabelText('Montant'));
    await user.type(sheet.getByLabelText('Montant'), '20');
    await user.click(sheet.getByRole('button', { name: 'OK' }));
    // A second one that, with the first, reaches it.
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    await user.type(sheet.getByLabelText('Montant'), '10');
    expect(sheet.getByRole('button', { name: 'OK' }).getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Escape}');
    // The amount lowered on the expense's step: the step of the split says it, and nothing is sent.
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.clear(field('Montant'));
    await user.type(field('Montant'), '20');
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(at(location)).toBe('/nouvelle-depense?etape=repartition');
    expect(
      screen.getByText(shown(`Les remises atteignent le montant de la dépense (${euros('20,00')}) : il ne resterait rien à payer.`)),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: /^Sans nom/ }).querySelector('[data-over="true"]')).not.toBeNull();
    // Taken away by its cross, said a discount.
    await user.click(screen.getByRole('button', { name: 'Retirer la remise Sans nom' }));
    expect(screen.queryByRole('list', { name: 'Montants à part' })).toBeNull();
    expect(posted).toStrictEqual([]);
  });

  it('says what was paid once a discount leaves the co-payers paying it all', async () => {
    const { user, location, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Pizzas');
    await user.type(field('Montant'), '20');
    await user.click(screen.getByRole('button', { name: 'Tous' }));
    await user.click(screen.getByRole('button', { name: 'Payé par Moi' }));
    const payers = within(screen.getByRole('dialog', { name: 'Payé par' }));
    await user.click(payers.getByRole('button', { name: 'Plusieurs payeurs' }));
    await user.click(payers.getByRole('button', { name: 'Alice' }));
    await user.type(payers.getByLabelText('Montant payé par Alice'), '5');
    await user.click(payers.getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
    const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
    await user.click(sheet.getByRole('button', { name: 'Remise' }));
    await user.type(sheet.getByLabelText('Montant'), '15');
    await user.click(sheet.getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(at(location)).toBe('/nouvelle-depense');
    });
    expect(screen.getAllByText(shown(`Les autres payeurs font les ${euros('5,00')} payés après remise.`)).length).toBeGreaterThan(0);
    expect(posted).toStrictEqual([]);
    // The amount lowered under the discount: nothing paid, which the split's step tells; the co-payers say nothing of it.
    await user.clear(field('Montant'));
    await user.type(field('Montant'), '10');
    await user.click(screen.getByRole('button', { name: 'Payé par Alice et moi' }));
    expect(within(screen.getByRole('dialog', { name: 'Payé par' })).queryByText(/Les autres payeurs/)).toBeNull();
  });

  it('marks in error the discounts that reach the amount, not one left without anyone', async () => {
    const { user } = await splitOfThree('30');
    for (const [amount, only] of [
      ['10', 'Chloé'],
      ['15', undefined],
    ] as const) {
      await user.click(screen.getByRole('button', { name: 'Montant à part ou remise' }));
      const sheet = within(screen.getByRole('dialog', { name: 'Montant à part' }));
      await user.click(sheet.getByRole('button', { name: 'Remise' }));
      await user.type(sheet.getByLabelText('Montant'), amount);
      if (only !== undefined) {
        await user.click(sheet.getByRole('button', { name: 'Effacer' }));
        await user.click(sheet.getByRole('button', { name: 'Bruno (moi)' }));
        await user.click(sheet.getByRole('button', { name: only }));
      }
      await user.click(sheet.getByRole('button', { name: 'OK' }));
    }
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.click(member('Chloé'));
    await user.clear(field('Montant'));
    await user.type(field('Montant'), '15');
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    const marks = within(screen.getByRole('list', { name: 'Montants à part' }))
      .getAllByRole('button', { name: /^Sans nom/ })
      .map((line) => line.querySelector('[data-over]')?.getAttribute('data-over'));
    expect(marks).toStrictEqual(['false', 'true']);
  });

  it('says what the expense owes a co-payer whose discount outweighs their share, what they paid included', async () => {
    // Chloé paid 2,00 € of the 15,00 € and her share is -5,00 €: she is owed 7,00 €.
    const entry = {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      total: 3_000,
      lines: ['m1', 'm2', 'm3'].map((id) => ({ member: id, weightHundredths: 100 })),
      items: [{ label: 'Code promo', amount: -1_500, members: ['m3'] }],
      coPayers: [{ member: 'm3', amount: 200 }],
    };
    const { user } = await openAsBruno('/operations/op-promo/modifier', {
      more: [change({ id: 'op-promo', date: '2026-11-07', title: 'Pizzas', entry })],
    });
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(screen.getByText(/^on lui doit 7,00\s€$/u)).toBeDefined();
  });
});

describe('several payers', () => {
  const sheet = () => screen.getByRole('dialog', { name: 'Payé par' });
  const inSheet = () => within(sheet());
  const rest = (name: string) => inSheet().getByLabelText(`Reste payé par ${name}`).textContent;

  it('turns the payer’s sheet to several payers: avatars toggle, the first pays the rest, the others type their amount', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Chez Lulu');
    await user.type(field('Montant'), '124');
    await user.click(member('Alice'));
    await user.click(screen.getByRole('button', { name: 'Payé par Moi' }));
    expect(inSheet().queryByText('Qui a payé combien')).toBeNull();
    await user.click(inSheet().getByRole('button', { name: 'Plusieurs payeurs' }));
    // The link goes away, the focus staying in the sheet.
    expect(inSheet().queryByRole('button', { name: 'Plusieurs payeurs' })).toBeNull();
    expect(document.activeElement).toBe(inSheet().getByRole('button', { name: 'OK' }));
    expect(inSheet().getByText('Qui a payé combien')).toBeDefined();
    expect(inSheet().getByText(shown(`total ${euros('124,00')}`))).toBeDefined();
    expect(rest('Bruno (moi)')).toBe('124,00');

    // A touch adds a payer without closing the sheet.
    await user.click(inSheet().getByRole('button', { name: 'Alice' }));
    expect(inSheet().getByRole('button', { name: 'Alice', pressed: true })).toBeDefined();
    expect(inSheet().getByRole('button', { name: 'Bruno (moi)', pressed: true })).toBeDefined();
    await user.type(inSheet().getByLabelText('Montant payé par Alice'), '30');
    expect(rest('Bruno (moi)')).toBe('94,00');
    await user.click(inSheet().getByRole('button', { name: 'OK' }));
    expect(screen.getByRole('button', { name: 'Payé par Alice et moi' })).toBeDefined();
    // The shares do not change.
    expect(screen.getByRole('button', { name: `Ajouter · ${euros('62,00')} chacun` })).toBeDefined();

    // Opened again, the sheet is still in several payers.
    await user.click(screen.getByRole('button', { name: 'Payé par Alice et moi' }));
    expect(inSheet().queryByRole('button', { name: 'Plusieurs payeurs' })).toBeNull();
    expect(inSheet().getByLabelText<HTMLInputElement>('Montant payé par Alice').value).toBe('30');
    await user.click(inSheet().getByRole('button', { name: 'OK' }));

    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(await screen.findByRole('heading', { name: 'Chez Lulu' })).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    const [sent] = posted;
    expect(sent !== undefined && 'entry' in sent ? sent.entry : undefined).toStrictEqual({
      version: 2,
      kind: 'expense',
      payer: 'm2',
      coPayers: [{ member: 'm1', amount: 3_000 }],
      total: 12_400,
      lines: [
        { member: 'm2', weightHundredths: 100 },
        { member: 'm1', weightHundredths: 100 },
      ],
    });
  });

  it('keeps a co-payer without an amount, or co-payers who pay the whole total, from being saved, told on the case and in the sheet', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Chez Lulu');
    await user.type(field('Montant'), '124');
    await user.click(screen.getByRole('button', { name: 'Payé par Moi' }));
    await user.click(inSheet().getByRole('button', { name: 'Plusieurs payeurs' }));
    await user.click(inSheet().getByRole('button', { name: 'Chloé' }));
    await user.click(inSheet().getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: addEqually }));
    const payerCase = screen.getByRole('button', { name: 'Payé par Chloé et moi' });
    expect(screen.getByText('Montant manquant pour Chloé.')).toBeDefined();
    await waitFor(() => {
      expect(document.activeElement).toBe(payerCase);
    });
    expect(payerCase.getAttribute('aria-invalid')).toBe('true');

    await user.click(payerCase);
    const amount = inSheet().getByLabelText('Montant payé par Chloé');
    expect(amount.getAttribute('aria-invalid')).toBe('true');
    expect(inSheet().getByText('Montant manquant.')).toBeDefined();
    await user.type(amount, '124');
    // Said at once in the sheet: the first payer would pay nothing.
    expect(rest('Bruno (moi)')).toBe('0,00');
    expect(inSheet().getByText('Les autres payeurs font le total.')).toBeDefined();
    await user.type(amount, ',5');
    expect(inSheet().getByText(shown(`Les autres payeurs dépassent le total de ${euros('0,50')}.`))).toBeDefined();
    await user.click(inSheet().getByRole('button', { name: 'OK' }));
    const message = document.getElementById(payerCase.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toBe(`Les autres payeurs dépassent le total de ${euros('0,50')}.`);
    expect(posted).toStrictEqual([]);
  });

  it('hands the rest to the next payer when the first is taken away, and leaves « Choisir » when nobody is left', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Chez Lulu');
    await user.type(field('Montant'), '124');
    await user.click(screen.getByRole('button', { name: 'Payé par Moi' }));
    await user.click(inSheet().getByRole('button', { name: 'Plusieurs payeurs' }));
    await user.click(inSheet().getByRole('button', { name: 'Alice' }));
    await user.type(inSheet().getByLabelText('Montant payé par Alice'), '30');
    await user.click(inSheet().getByRole('button', { name: 'Chloé' }));
    await user.type(inSheet().getByLabelText('Montant payé par Chloé'), '20');
    expect(rest('Bruno (moi)')).toBe('74,00');

    // Bruno taken away: Alice pays the rest, her 30,00 dropped.
    await user.click(inSheet().getByRole('button', { name: 'Bruno (moi)' }));
    expect(rest('Alice')).toBe('104,00');
    expect(inSheet().queryByLabelText('Montant payé par Alice')).toBeNull();
    // The cross of a co-payer takes them away too.
    await user.click(inSheet().getByRole('button', { name: 'Retirer Chloé des payeurs' }));
    expect(inSheet().queryByLabelText('Montant payé par Chloé')).toBeNull();
    await user.click(inSheet().getByRole('button', { name: 'OK' }));
    // A single payer left: the sheet opens again on a single choice.
    await user.click(screen.getByRole('button', { name: 'Payé par Alice' }));
    expect(inSheet().getByRole('button', { name: 'Plusieurs payeurs' })).toBeDefined();
    await user.click(inSheet().getByRole('button', { name: 'Plusieurs payeurs' }));
    await user.click(inSheet().getByRole('button', { name: 'Alice' }));
    await user.click(inSheet().getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: addEqually }));
    expect(screen.getByRole('button', { name: 'Payé par Choisir' }).getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Choisis qui a payé.')).toBeDefined();
  });

  it('opens an expense paid by several with its payers, saved unchanged as the same entry', async () => {
    const entry = {
      version: 2,
      kind: 'expense',
      payer: 'm1',
      coPayers: [{ member: 'm2', amount: 4_000 }],
      total: 10_000,
      lines: [
        { member: 'm1', weightHundredths: 100 },
        { member: 'm2', weightHundredths: 100 },
        { member: 'm3', weightHundredths: 100 },
      ],
    };
    const { user, posted } = await openAsBruno('/operations/e4/modifier', {
      more: [change({ id: 'e4', date: '2026-11-07', title: 'Courses', entry })],
    });
    expect(screen.queryByText(/version plus récente/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Payé par Alice et moi' }));
    expect(rest('Alice')).toBe('60,00');
    expect(inSheet().getByLabelText<HTMLInputElement>('Montant payé par Bruno (moi)').value).toBe('40,00');
    await user.click(inSheet().getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted).toMatchObject([{ id: 'e4', entry }]);
  });
});

describe('a send under way', () => {
  it('queues once on a double click', async () => {
    const { user, posted } = await openAsBruno('/nouvelle-depense');
    await user.type(field('Quoi'), 'Péage');
    await user.type(field('Montant'), '10');
    await user.dblClick(screen.getByRole('button', { name: addEqually }));
    expect(await screen.findByRole('heading', { name: 'Péage' })).toBeDefined();
    await waitFor(() => {
      expect(screen.queryByText("En attente d'envoi")).toBeNull();
    });
    expect(posted).toHaveLength(1);
  });

  it('puts the focus on the first field in error, or on the split when only it is wrong', async () => {
    const { user } = await openAsBruno('/nouvelle-depense');
    await user.click(screen.getByRole('button', { name: addEqually }));
    await waitFor(() => {
      expect(document.activeElement).toBe(field('Quoi'));
    });
    await user.type(field('Quoi'), 'Péage');
    await user.type(field('Montant'), '10');
    await user.click(member('Bruno (moi)'));
    await user.click(screen.getByRole('button', { name: addEqually }));
    await waitFor(() => {
      expect(document.activeElement?.tagName).toBe('FIELDSET');
    });
  });
});

describe('modifying or deleting what is gone', () => {
  it('does not open in the form a reimbursement to several members', async () => {
    await openAsBruno('/operations/op-split/modifier', {
      more: [
        change({
          id: 'op-split',
          date: '2026-11-07',
          payer: 'm2',
          lines: [
            ['m1', 300],
            ['m3', 200],
          ],
          kind: 'reimbursement',
        }),
      ],
    });
    expect(
      screen.getByText('Ce remboursement va à plusieurs membres : il ne se modifie pas dans cette version, seulement se supprime.'),
    ).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  });

  it('does not open in the form a reimbursement back to who gives it, which only another receiver would lift', async () => {
    await openAsBruno('/operations/op-self/modifier', {
      more: [change({ id: 'op-self', date: '2026-11-07', payer: 'm2', lines: [['m2', 300]], kind: 'reimbursement' })],
    });
    expect(
      screen.getByText('Ce remboursement va à celui qui le donne : il ne se modifie pas dans cette version, seulement se supprime.'),
    ).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  });

  it('says so for the form of an unknown operation', async () => {
    await openAsBruno('/operations/op-nowhere/modifier');
    expect(screen.getByText("Cette dépense n'existe pas, ou elle a été supprimée.")).toBeDefined();
  });

  it('deletes without network: the operation leaves the list at once, the deletion sent when the server answers', async () => {
    let offline = false;
    const { user, posted } = await openAsBruno('/operations/op-shopping', { down: () => offline });
    offline = true;
    await user.click(screen.getByRole('button', { name: 'Supprimer la dépense' }));
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText("Aucune dépense pour l'instant.")).toBeDefined();
    offline = false;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(posted).toMatchObject([{ id: 'op-shopping', deleted: true }]);
    });
    expect(screen.getByText("Aucune dépense pour l'instant.")).toBeDefined();
  });
});

describe('probable participants', () => {
  const names = ['Alice', 'Bruno', 'Chloé', 'Denis', 'Emma', 'Félix', 'Gaspard', 'Hugo', 'Inès', 'Jules', 'Karim', 'Léa'];
  const group = groupResponseSchema.parse({ title: 'Coloc', members: names.map((name, index) => ({ id: `m${String(index + 1)}`, name })) });
  const section = (title: string) =>
    within(screen.getByRole('list', { name: title }))
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'));
  // With me: Chloé on 2026-11-05, Denis on 2026-11-08.
  const shared = [
    change({
      id: 'a',
      date: '2026-11-05',
      payer: 'm2',
      lines: [
        ['m2', 100],
        ['m3', 100],
      ],
    }),
    change({
      id: 'b',
      date: '2026-11-08',
      payer: 'm2',
      lines: [
        ['m2', 100],
        ['m4', 100],
      ],
    }),
  ];

  it('shows first who shares the most expenses with me up to the day, read again with the day until the grid is touched', async () => {
    const { user } = await openAsBruno('/nouvelle-depense', {
      group,
      withoutShopping: true,
      more: shared,
    });
    fireEvent.change(field('Quand'), { target: { value: '2026-11-08' } });
    // Denis on the same day before Chloé, nobody else shared anything with me.
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Denis', 'Chloé']);
    expect(section('Les autres')).toStrictEqual(['Alice', 'Emma', 'Félix', 'Gaspard', 'Hugo', 'Inès', 'Jules', 'Karim', 'Léa']);
    fireEvent.change(field('Quand'), { target: { value: '2026-11-06' } });
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Chloé']);

    // Touched, the grid stays as it is whatever the day.
    await user.click(member('Chloé'));
    fireEvent.change(field('Quand'), { target: { value: '2026-11-08' } });
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Chloé']);
    expect(screen.getByText('Pour qui · 2 sur 12')).toBeDefined();
  });

  it('checks and clears one section at a time, « Effacer » leaving me as I am', async () => {
    const { user } = await openAsBruno('/nouvelle-depense', { group, withoutShopping: true, more: shared });
    fireEvent.change(field('Quand'), { target: { value: '2026-11-08' } });
    const quick = (title: string, name: string) => screen.getByRole('button', { name, description: title });
    const checked = () =>
      ['Participants probables', 'Les autres'].flatMap((title) =>
        within(screen.getByRole('list', { name: title }))
          .queryAllByRole('button', { pressed: true })
          .map((button) => button.getAttribute('aria-label')),
      );
    await user.click(quick('Participants probables', 'Tous'));
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Denis', 'Chloé']);
    await user.click(member('Alice'));
    await user.click(quick('Participants probables', 'Effacer'));
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Alice']);
    await user.click(quick('Les autres', 'Effacer'));
    expect(checked()).toStrictEqual(['Bruno (moi)']);
    await user.click(quick('Les autres', 'Tous'));
    expect(checked()).toStrictEqual(['Bruno (moi)', 'Alice', 'Emma', 'Félix', 'Gaspard', 'Hugo', 'Inès', 'Jules', 'Karim', 'Léa']);
    // Out of the split, I stay out of it.
    await user.click(member('Bruno (moi)'));
    await user.click(quick('Les autres', 'Effacer'));
    expect(checked()).toStrictEqual([]);
  });

  it('keeps the sections touched by « Tous » back from the split', async () => {
    const { user } = await openAsBruno('/nouvelle-depense', { group, withoutShopping: true, more: shared });
    fireEvent.change(field('Quand'), { target: { value: '2026-11-06' } });
    await user.type(field('Montant'), '24');
    await user.click(screen.getByRole('button', { name: 'Tous', description: 'Participants probables' }));
    fireEvent.change(field('Quand'), { target: { value: '2026-11-08' } });
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Chloé']);
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    window.history.back();
    await screen.findByRole('button', { name: 'Modifier la répartition' });
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Chloé']);
  });

  it('leaves the expense being modified out of its own history', async () => {
    await openAsBruno('/operations/b/modifier', { group, withoutShopping: true, more: shared });
    // Denis shares only the expense itself: Chloé alone shared another with me.
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Chloé']);
  });

  it('reads the sections again with the tags chosen', async () => {
    const two = (id: string, date: string, other: string, tags = {}) =>
      change({
        id,
        date,
        payer: 'm2',
        lines: [
          ['m2', 100],
          [other, 100],
        ],
        tags,
      });
    const { user } = await openAsBruno('/nouvelle-depense', {
      group: { ...group, tagTypes: testTaggedGroup.tagTypes, tags: testTaggedGroup.tags },
      withoutShopping: true,
      more: [two('c', '2026-11-01', 'm3', { category: 't-groceries' }), two('d1', '2026-11-02', 'm4'), two('d2', '2026-11-03', 'm4')],
    });
    fireEvent.change(field('Quand'), { target: { value: '2026-11-08' } });
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Denis', 'Chloé']);
    // « Courses » chosen: Chloé's expense in common weighs 1 + 2, over Denis's two.
    await user.click(within(screen.getByRole('group', { name: 'Étiquettes' })).getByRole('button', { name: 'Ajouter une étiquette' }));
    const sheet = screen.getByRole('dialog', { name: 'Étiquettes' });
    await user.click(within(within(sheet).getByRole('region', { name: 'Catégorie' })).getByRole('button', { name: 'Courses' }));
    expect(section('Participants probables')).toStrictEqual(['Bruno (moi)', 'Chloé', 'Denis']);
  });

  it('keeps a single grid for a group that holds in the section', async () => {
    await openAsBruno('/nouvelle-depense');
    expect(screen.queryByText('Participants probables')).toBeNull();
  });
});
