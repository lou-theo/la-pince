import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno } from '../testing/group.ts';

// Each test its own link: the copy an earlier test kept would show first.
let tests = 0;
const nextToken = () => `demo-token-of-the-deletion-tests-${String((tests += 1))}`.padEnd(40, '0');

afterEach(() => {
  vi.restoreAllMocks();
});

const opener = () => screen.getByRole('button', { name: 'Supprimer la dépense' });
const sheet = () => screen.getByRole('dialog', { name: 'Supprimer « Courses » ?' });
const submit = () => within(sheet()).getByRole('button', { name: 'Supprimer' });

/** Calls `onAdd` before the outbox of this phone keeps what it is handed. */
const beforeQueued = (onAdd: () => void) => {
  const store = IDBObjectStore.prototype;
  const add = Reflect.get<IDBObjectStore, 'add'>(store, 'add');
  vi.spyOn(store, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'outbox') {
      onAdd();
    }
    return Reflect.apply<IDBObjectStore, typeof args, IDBRequest<IDBValidKey>>(add, this, args);
  });
};

describe('deleting an operation', () => {
  it('asks in a sheet, then deletes it and goes back to the list in place of the detail', async () => {
    const { user, location, posted } = await openAsBruno(nextToken(), '/operations/op-shopping');
    const steps = location.history.length;
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(opener());
    expect(within(sheet()).getByText('Elle disparaît de la liste et des soldes de tous.')).toBeDefined();
    await user.click(submit());
    expect(await screen.findByText("Aucune dépense pour l'instant.")).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(location.history).toHaveLength(steps);
    await waitFor(() => {
      expect(posted).toMatchObject([{ id: 'op-shopping', title: 'Courses', deleted: true, author: 'm2' }]);
    });
  });

  it('asks of a reimbursement by its title too, the sentence agreeing with it', async () => {
    const back = change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', payer: 'm3', lines: [['m1', 500]], kind: 'reimbursement' });
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-back', { more: [back] });
    await user.click(screen.getByRole('button', { name: 'Supprimer le remboursement' }));
    const asked = screen.getByRole('dialog', { name: 'Supprimer « Rendu » ?' });
    expect(within(asked).getByText('Il disparaît de la liste et des soldes de tous.')).toBeDefined();
    await user.click(within(asked).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => {
      expect(posted).toMatchObject([{ id: 'op-back', deleted: true }]);
    });
  });

  it('changes nothing when left by « Annuler », Escape or the backdrop', async () => {
    const { user, location, posted } = await openAsBruno(nextToken(), '/operations/op-shopping');
    const steps = location.history.length;
    const queued = vi.fn();
    beforeQueued(queued);
    const ways = [
      () => {
        fireEvent.click(within(sheet()).getByRole('button', { name: 'Annuler' }));
      },
      () => {
        fireEvent.keyDown(submit(), { key: 'Escape' });
      },
      () => {
        fireEvent.pointerDown(sheet());
        fireEvent.click(sheet());
      },
    ];
    for (const leave of ways) {
      await user.click(opener());
      leave();
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
    }
    expect(screen.getByRole('heading', { level: 2, name: 'Courses' })).toBeDefined();
    expect(location.history).toHaveLength(steps);
    expect(queued).not.toHaveBeenCalled();
    expect(posted).toStrictEqual([]);
  });

  it('deletes once on a double touch, even within one frame', async () => {
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-shopping');
    await user.click(opener());
    const queued = vi.fn();
    beforeQueued(queued);
    const button = submit();
    // Outside of `act`, React renders after both.
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(await screen.findByText("Aucune dépense pour l'instant.")).toBeDefined();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(queued).toHaveBeenCalledTimes(1);
  });

  it('does not take for an answer the second touch of a double touch on the link, which lands on its button', async () => {
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-shopping');
    await user.click(opener());
    const queued = vi.fn();
    beforeQueued(queued);
    fireEvent.click(submit(), { detail: 2 });
    expect(submit().getAttribute('aria-disabled')).toBe('false');
    expect(queued).not.toHaveBeenCalled();
    expect(posted).toStrictEqual([]);
  });

  it('says in the sheet that the phone could not keep the deletion, « Supprimer » offered again', async () => {
    const { user, posted } = await openAsBruno(nextToken(), '/operations/op-shopping');
    await user.click(opener());
    beforeQueued(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await user.click(submit());
    expect((await within(sheet()).findByRole('alert')).textContent).toBe(
      "Ce téléphone n'a pas pu garder la saisie (stockage plein ou refusé) : libère de la place, puis réessaie.",
    );
    expect(submit().getAttribute('aria-disabled')).toBe('false');
    expect(posted).toStrictEqual([]);
    // Asked again, the sheet does not repeat the last refusal.
    await user.click(within(sheet()).getByRole('button', { name: 'Annuler' }));
    await user.click(opener());
    expect(within(sheet()).queryByRole('alert')).toBeNull();
  });
});
