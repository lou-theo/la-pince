import type { MemberId } from '@la-pince/core';

import { completionIn, formReducer, type FormState, hasChanged, readEntry, restTaker, typedOf } from './operationForm.ts';

/**
 * What an expense about to be saved leaves to nobody, asked before it is (docs/decisions/depense-a-completer.md), one thing at a time in this order:
 * - `dishes`, separate amounts to pay without anyone, `missing` being who has nothing yet, `discounts` whether some have nobody either;
 * - `discounts` without anyone;
 * - `people`, members without an amount while something is left: `amount`;
 * - `rest`, what is left once everyone has something, `typed` when it is an amount for each;
 * - `nothing`, members with nothing of their own though nothing is left, `fees` when they share common costs alone.
 */
type Asked =
  | { readonly kind: 'dishes'; readonly count: number; readonly missing: readonly MemberId[]; readonly discounts: boolean }
  | { readonly kind: 'discounts'; readonly count: number; readonly amount: string; readonly missing: readonly MemberId[] }
  | { readonly kind: 'people'; readonly members: readonly MemberId[]; readonly amount: number; readonly missing: readonly MemberId[] }
  | { readonly kind: 'rest'; readonly amount: number; readonly typed: boolean }
  | { readonly kind: 'nothing'; readonly members: readonly MemberId[]; readonly fees: boolean };

/** The question, with the form that each answer saves: complete, what is left given out (`shared`), or to complete (`waiting`); none, not offered. */
export type RestQuestion = Asked & { readonly shared?: FormState; readonly waiting?: FormState };

interface AskedOn {
  /** The form as it opened. */
  readonly opened: FormState;
  /** Whether the expense is already saved: who shares what is left is then asked only when its split changed, never for a title. */
  readonly saved: boolean;
  /** Whether it is saved from the split's step: opened and left as it was, the split asks; the expense's step says « à parts égales » itself. */
  readonly onSplit: boolean;
}

/** Whether the split says something else than when the form opened, the names of its separate amounts aside: as a title, they give nothing to anyone. */
const splitChanged = (opened: FormState, state: FormState): boolean => {
  const unnamed = (form: FormState) => form.items.map((item) => ({ ...item, label: '', description: '' }));
  const { mode, checked, amounts, weights } = opened;
  return hasChanged({ ...state, mode, checked, amounts, weights, items: unnamed(opened) }, { ...state, items: unnamed(state) });
};

/**
 * What to ask before saving the form, none when it says who pays everything. Never on an expense that opened to complete, unless an answer still
 * waiting here had completed it: leaving something again is then a choice, as on any complete expense. Nor on an income or a reimbursement.
 */
export function restQuestion(state: FormState, { opened, saved, onSplit }: AskedOn): RestQuestion | undefined {
  const reopened = state.toComplete === true;
  if (state.kind !== 'expense' || (reopened && completionIn(opened)?.complete !== true)) {
    return undefined;
  }
  // A split by shares cannot wait: a share takes whatever is left, so that nothing would be missing.
  const weights = state.mode === 'weights';
  const waiting: FormState | undefined = weights
    ? undefined
    : reopened
      ? state
      : { ...state, toComplete: true, mode: 'amounts', amounts: state.mode === 'amounts' ? state.amounts : {} };
  const answers = (shared: FormState | undefined) => ({
    ...(shared !== undefined && readEntry(shared).ok ? { shared } : {}),
    ...(waiting === undefined ? {} : { waiting }),
  });
  const left = waiting === undefined ? undefined : completionIn(waiting);

  const unassigned = state.items.filter((item) => item.members.length === 0);
  const [first] = unassigned;
  if (first !== undefined) {
    const given = { ...state, items: state.items.map((item) => (item.members.length === 0 ? { ...item, members: [...state.checked] } : item)) };
    const offered = answers(weights ? given : undefined);
    const dishes = unassigned.filter((item) => item.discount !== true).length;
    const missing = left?.missing ?? [];
    return dishes > 0
      ? { kind: 'dishes', count: dishes, missing, discounts: dishes < unassigned.length, ...offered }
      : { kind: 'discounts', count: unassigned.length, amount: first.amount, missing, ...offered };
  }
  if (waiting === undefined || left === undefined) {
    return undefined;
  }

  const { looseRest, missing } = left;
  const open = state.checked.filter((member) => typedOf(waiting, member) === '');
  const asksWho = reopened || !saved || splitChanged(opened, state);
  if (looseRest > 0) {
    // Beside separate amounts, and no amount typed for anyone, the rest is meant for all of them: shared equally, without a question.
    const sharesRest = open.length > 0 && !reopened;
    const someTyped = open.length < state.checked.length;
    const untouched = state.mode === 'amounts' && state.items.length === 0 && state.checked.length > 1 && onSplit;
    if (sharesRest) {
      return asksWho && (someTyped || untouched) ? { kind: 'people', members: open, amount: looseRest, missing, ...answers(state) } : undefined;
    }
    return missing.length > 0
      ? { kind: 'people', members: missing, amount: looseRest, missing, ...answers(restTaker(state) && formReducer(state, { type: 'giveRest' })) }
      : { kind: 'rest', amount: looseRest, typed: open.length === 0, ...answers(formReducer(state, { type: 'shareRest' })) };
  }
  // A line that gets nothing is an error of the form, told as before.
  if (missing.length === 0 || !asksWho || !readEntry(state).ok) {
    return undefined;
  }
  const fees = missing.every((member) => state.items.some((item) => item.discount !== true && item.members.includes(member)));
  return { kind: 'nothing', members: missing, fees, ...answers(reopened ? undefined : state) };
}
