import {
  type Change,
  changeSchema,
  completionOf,
  type LiveRevision,
  memberIdSchema,
  mergeRevision,
  operationSchema,
  revisionIdSchema,
} from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { overlay, type ShownOperation, splitOperations } from './group.ts';
import { editExpense, type FormAction, formReducer, type FormState, readForm, sharedRest } from './operationForm.ts';

// What a change says it starts from, whatever the version its form opened: a bar of 60,00 € for three, paid by Basile.
const [me, basile, firmin] = ['me', 'basile', 'firmin'].map((id) => memberIdSchema.parse(id)) as [
  ReturnType<typeof memberIdSchema.parse>,
  ReturnType<typeof memberIdSchema.parse>,
  ReturnType<typeof memberIdSchema.parse>,
];
const all = [me, basile, firmin];
const entryOf = (amounts: Readonly<Record<string, number>>, fields: object = {}) => ({
  version: 3,
  kind: 'expense',
  payer: basile,
  total: 6_000,
  participants: all,
  lines: Object.entries(amounts).map(([member, amount]) => ({ member, amount })),
  ...fields,
});
const revision = { id: 'bar', title: 'Bar', date: '2026-12-10' };
const onServer = (revisionId: string, entry: object, seq = 1): Change => changeSchema.parse({ ...revision, revisionId, seq, createdSeq: 1, entry });
const entered = (revisionId: string, entry: object, fields: object = {}) =>
  operationSchema.parse({ ...revision, revisionId, entry, ...fields }) as LiveRevision;

/** The expense as the phone shows it, over the copy of the server and the revisions waiting. */
function shown(server: Change | undefined, ...outbox: LiveRevision[]): ShownOperation {
  const { revisions, pending } = overlay(new Map(server === undefined ? [] : [[server.id, server]]), outbox);
  const [expense] = splitOperations(revisions, pending).alive;
  if (expense === undefined) {
    throw new Error('a live expense');
  }
  return expense;
}
let drawn = 0;
function saved(form: FormState): LiveRevision {
  const read = readForm(form, { revisionId: revisionIdSchema.parse(`saved-${String((drawn += 1))}`), author: me });
  if (!read.ok || !('entry' in read.value)) {
    throw new Error('the form reads');
  }
  return read.value;
}
const apply = (state: FormState, ...actions: FormAction[]) => actions.reduce(formReducer, state);
const amount = (member: typeof me, value: string): FormAction => ({ type: 'memberAmount', member, value });
const startOf = (expense: ShownOperation) => saved(editExpense(expense)).basedOn;

describe('the version an answer starts from', () => {
  it('is the one the server wrote, when it was read from it', () => {
    expect(startOf(shown(onServer('r1', entryOf({}))))).toStrictEqual({ revision: 'r1', as: 'written' });
  });

  it('is the one sent, while it waits', () => {
    const start = { revision: 'r1', as: 'written' };
    const mine = entered('r2', entryOf({ me: 1_000 }), { basedOn: start });
    expect(startOf(shown(onServer('r1', entryOf({})), mine))).toStrictEqual({ revision: 'r2', as: 'sent' });
    // Entered here and not on the server yet.
    expect(startOf(shown(undefined, entered('r1', entryOf({}))))).toStrictEqual({ revision: 'r1', as: 'sent' });
  });

  it('is the one the server wrote under the same identifier, the answers of others added, once the phone read it', () => {
    const mine = entered('r2', entryOf({ me: 1_000 }), { basedOn: { revision: 'r1', as: 'written' } });
    const added = onServer('r2', entryOf({ me: 1_000, firmin: 1_000 }), 3);
    expect(startOf(shown(added, mine))).toStrictEqual({ revision: 'r2', as: 'written' });
  });

  it('stays the one sent in a form opened before the server answered', () => {
    const server = onServer('r1', entryOf({}));
    const first = saved(apply(editExpense(shown(server)), amount(me, '10')));
    const form = editExpense(shown(server, first));
    // The server adds the first to the answer of Firmin, then receives what was typed meanwhile.
    const written = mergeRevision(server as LiveRevision, entered('r2', entryOf({ firmin: 1_500 })), first);
    const second = saved(apply(form, amount(me, '12')));
    expect(second.basedOn).toStrictEqual({ revision: first.revisionId, as: 'sent' });
    expect(written.ok && mergeRevision(first, written.operation, second)).toMatchObject({
      ok: true,
      operation: { entry: { lines: [{ amount: 1_500 }, { amount: 1_200 }].map((line) => expect.objectContaining(line) as unknown) } },
    });
  });

  it('is each time the one before, for an answer changed twice without network', () => {
    const server = onServer('r1', entryOf({}));
    const first = saved(apply(editExpense(shown(server)), amount(me, '10')));
    const second = saved(apply(editExpense(shown(server, first)), amount(me, '20')));
    expect(first.basedOn).toStrictEqual({ revision: 'r1', as: 'written' });
    expect(second.basedOn).toStrictEqual({ revision: first.revisionId, as: 'sent' });
    expect(startOf(shown(server, first, second))).toStrictEqual({ revision: second.revisionId, as: 'sent' });
  });

  it('is said by no change of an expense complete for the server, nor of an ordinary one that waits', () => {
    const complete = entryOf({ me: 2_000, basile: 2_000, firmin: 2_000 });
    expect(startOf(shown(onServer('r1', complete)))).toBeUndefined();
    const ordinary = { version: 1, kind: 'expense', payer: basile, total: 6_000, lines: all.map((member) => ({ member, weight: 1 })) };
    expect(startOf(shown(undefined, entered('r1', ordinary)))).toBeUndefined();
  });
});

describe('an answer that completes the expense, changed again before it is sent', () => {
  const server = onServer('r1', entryOf({ me: 2_000, basile: 2_000 }));
  const completing = saved(apply(editExpense(shown(server)), amount(firmin, '20')));
  const reopened = () => editExpense(shown(server, completing));

  it('is still an answer, its amounts as typed though they are equal', () => {
    expect(completing.entry.version).toBe(2);
    expect(reopened()).toMatchObject({ toComplete: true, checked: all, amounts: { me: '20,00', basile: '20,00', firmin: '20,00' } });
    expect(saved(reopened()).basedOn).toStrictEqual({ revision: completing.revisionId, as: 'sent' });
  });

  // Meanwhile Basile corrected the date, which the server kept with the answer.
  const current = { ...completing, date: '2026-12-11' };

  it('is added by the server for a title alone', () => {
    const second = saved(apply(reopened(), { type: 'title', value: 'Bar du port' }));
    expect(mergeRevision(completing, current, second)).toMatchObject({ ok: true, operation: { title: 'Bar du port', date: '2026-12-11' } });
  });

  it('is added by the server with a dish put apart', () => {
    const dish = { label: 'Pinte', amount: '5', members: [me] };
    const second = saved(apply(reopened(), amount(me, '15'), { type: 'item', index: undefined, item: dish }));
    const merged = mergeRevision(completing, { ...current, entry: { ...current.entry, payer: firmin } }, second);
    expect(merged).toMatchObject({ ok: true, operation: { entry: { payer: firmin, items: [{ label: 'Pinte', amount: 500 }] } } });
  });

  it('opens with who has a dish and no amount of their own', () => {
    const dishes = entryOf({ me: 2_000 }, { items: [{ id: 'i1', label: 'Tournée', amount: 4_000, members: [basile, firmin] }] });
    const waiting = entered('r2', dishes, { basedOn: { revision: 'r1', as: 'written' } });
    expect(editExpense(shown(server, waiting)).checked).toStrictEqual(all);
  });
});

describe('what is left of an expense, shared between all from its detail', () => {
  const sharedOf = (entry: object) => {
    const expense = shown(onServer('r1', entry));
    if (!('completion' in expense)) {
      throw new Error('an expense to complete');
    }
    return sharedRest(expense);
  };

  it('completes it, as common costs, once everyone has something', () => {
    const form = sharedOf(entryOf({ me: 2_000, basile: 2_000, firmin: 1_530 }));
    expect(form && saved(form)).toMatchObject({
      basedOn: { revision: 'r1', as: 'written' },
      entry: { version: 2, items: [{ amount: 470, members: all, common: true }] },
    });
  });

  it.each([
    ['someone has nothing', entryOf({ me: 2_000, basile: 2_000 })],
    ['a dish is for nobody', entryOf({ me: 1_000, basile: 1_000, firmin: 1_000 }, { items: [{ id: 'i1', amount: 1_000, members: [] }] })],
    [
      'it has as many dishes as an entry holds',
      entryOf({}, { items: Array.from({ length: 100 }, (_, i) => ({ id: `i${String(i)}`, amount: 50, members: all })) }),
    ],
    ['only a discount is', entryOf({ me: 2_000, basile: 2_000, firmin: 2_000 }, { items: [{ id: 'i1', amount: -100, members: [] }] })],
  ])('is not offered while %s', (_, entry) => {
    expect(completionOf(entry as never).complete).toBe(false);
    expect(sharedOf(entry)).toBeUndefined();
  });
});
