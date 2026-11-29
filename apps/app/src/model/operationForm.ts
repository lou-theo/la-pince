import {
  computeEffect,
  type Effect,
  type Emoji,
  enteredAmountSchema,
  type EntryV1,
  entryV1Schema,
  type Kind,
  MAX_WEIGHT,
  type MemberId,
  type Operation,
  type OperationId,
  operationSchema,
  operationTitleSchema,
  type RevisionId,
} from '@la-pince/core';

import type { OperationView } from './group.ts';
import { centsToInput } from './money.ts';

/**
 * How an expense is split: the same share for each member checked; amounts typed for some members, the others sharing what is left equally; or
 * a number of shares (a weight) for each member. `amounts` and `weights` are the two tabs of the split's step; one with nothing customized (no
 * amount typed, the same weight for all) saves as an equal split.
 */
export type SplitMode = 'equal' | 'amounts' | 'weights';

/** What the form of an expense or a reimbursement holds, as typed: amounts stay strings until the form is read. */
export interface FormState {
  /** Fixed when the form opens: the leftover cent of a split depends on it, so the preview shows what will be saved. */
  readonly id: OperationId;
  readonly kind: Kind;
  readonly title: string;
  readonly date: string;
  /** Total of the expense or of the reimbursement; may stay empty when every member's amount is typed. */
  readonly amount: string;
  /** Who paid the expense or gives the reimbursement; none on a reimbursement opened from who receives it, until it is chosen. */
  readonly payer: MemberId | undefined;
  readonly mode: SplitMode;
  /** Members of the split, whatever its mode; for a reimbursement, the single member who receives it. */
  readonly checked: readonly MemberId[];
  /** Amount typed for members of a split by amounts, fixed; a member without one shares what is left. Only those of the members checked count. */
  readonly amounts: Readonly<Record<MemberId, string>>;
  /** Number of shares of members of a split by shares; a member without one has 1. Each tab keeps its own values, only the active one counts. */
  readonly weights: Readonly<Record<MemberId, number>>;
  /** The emoji of the operation opened, saved back with it until the form lets one choose it. */
  readonly emoji?: Emoji;
}

export type FormAction =
  | { readonly type: 'title' | 'date' | 'amount'; readonly value: string }
  | { readonly type: 'payer' | 'toggle' | 'receiver' | 'release'; readonly member: MemberId }
  | { readonly type: 'tab'; readonly mode: 'amounts' | 'weights' }
  | { readonly type: 'checkAll'; readonly members: readonly MemberId[] }
  | { readonly type: 'uncheckAll' | 'equalize' }
  | { readonly type: 'memberAmount'; readonly member: MemberId; readonly value: string }
  | { readonly type: 'weight'; readonly member: MemberId; readonly step: 1 | -1 };

const without = <T>(record: Readonly<Record<MemberId, T>>, member: MemberId) =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== member)) as Record<MemberId, T>;

export function formReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case 'title':
    case 'date':
    case 'amount':
      return { ...state, [action.type]: action.value };
    case 'payer':
      return { ...state, payer: action.member };
    case 'toggle': {
      if (!state.checked.includes(action.member)) {
        return { ...state, checked: [...state.checked, action.member] };
      }
      // A member taken out of the split comes back with an empty line and one share.
      return {
        ...state,
        checked: state.checked.filter((member) => member !== action.member),
        amounts: without(state.amounts, action.member),
        weights: without(state.weights, action.member),
      };
    }
    case 'receiver':
      return { ...state, checked: [action.member] };
    case 'release':
      return { ...state, amounts: without(state.amounts, action.member) };
    case 'tab':
      return { ...state, mode: action.mode };
    case 'checkAll':
      return { ...state, checked: [...action.members] };
    case 'uncheckAll':
      return { ...state, checked: [], amounts: {}, weights: {} };
    case 'equalize':
      return { ...state, mode: 'equal', amounts: {}, weights: {} };
    case 'memberAmount':
      return { ...state, amounts: { ...state.amounts, [action.member]: action.value } };
    case 'weight': {
      // The minus stops at one share: a member at none would be a line at 0, an error; leaving the split is unchecking them.
      const weight = Math.min(MAX_WEIGHT, Math.max(1, weightOf(state, action.member) + action.step));
      return { ...state, weights: { ...state.weights, [action.member]: weight } };
    }
  }
}

/** Number of shares of a member in a split by shares. */
export function weightOf(state: FormState, member: MemberId): number {
  return state.weights[member] ?? 1;
}

/** Amount typed for a member, trimmed; empty when none, the member then sharing what is left. */
export function typedOf(state: FormState, member: MemberId): string {
  return (state.amounts[member] ?? '').trim();
}

/** Whether the split says more than equal shares: an amount typed in a split by amounts, or weights not all the same in a split by shares. */
export function isCustomized(state: FormState): boolean {
  if (state.mode === 'amounts') {
    return state.checked.some((member) => typedOf(state, member) !== '');
  }
  if (state.mode === 'weights') {
    return new Set(state.checked.map((member) => weightOf(state, member))).size > 1;
  }
  return false;
}

/** The mode the form saves in: a split by amounts or by shares that precises nothing is an equal split. */
export function savedMode(state: FormState): SplitMode {
  return isCustomized(state) ? state.mode : 'equal';
}

/** A new expense: paid by who I am, for me alone at first, an expense concerning 3 members in the median and never the whole group. */
export function newExpense({ id, me, today }: { id: OperationId; me: MemberId; today: string }): FormState {
  return { id, kind: 'expense', title: '', date: today, amount: '', payer: me, mode: 'equal', checked: [me], amounts: {}, weights: {} };
}

/** A new reimbursement, with who gives it or who receives it when the page opens from one of them, and its amount when there is one. */
export function newReimbursement({
  id,
  title,
  today,
  from,
  to,
  amount,
}: {
  id: OperationId;
  title: string;
  today: string;
  from: MemberId | undefined;
  to: MemberId | undefined;
  amount: number | undefined;
}): FormState {
  return {
    id,
    kind: 'reimbursement',
    title,
    date: today,
    amount: amount === undefined ? '' : centsToInput(amount),
    payer: from,
    mode: 'amounts',
    checked: to === undefined ? [] : [to],
    amounts: {},
    weights: {},
  };
}

/** An operation the form can open: entered in version 1, the only version the form writes. */
export type EditableOperation = OperationView & { readonly entry: EntryV1 };

/**
 * Whether the form can open the operation. A version 2 (separate amounts, shares with decimals) comes from a newer app, whose form alone writes it
 * back without losing what it holds: this one only deletes it.
 */
export function isEditable(operation: OperationView): operation is EditableOperation {
  return operation.entry.version === 1;
}

/**
 * The form of an operation to modify, opened so that saving it unchanged keeps every share to the cent:
 * - equal weights, or fixed amounts that an equal split of the total gives back exactly (most imported expenses): an equal split;
 * - unequal weights alone: a split by shares, as they are;
 * - fixed amounts with equal weights: the amounts typed, the other members sharing what is left;
 * - anything else (fixed amounts that are not equal shares, fixed amounts mixed with unequal weights): every member's share typed.
 */
export function editForm(operation: EditableOperation): FormState {
  const { entry, effect } = operation;
  const base = {
    id: operation.id,
    kind: entry.kind,
    title: operation.title,
    date: operation.date,
    ...(operation.emoji === undefined ? {} : { emoji: operation.emoji }),
    payer: entry.payer,
    amount: centsToInput(effect.total),
    amounts: {},
    weights: {},
  };
  if (entry.kind === 'reimbursement') {
    return { ...base, mode: 'amounts', checked: effect.shares.map((share) => share.member) };
  }
  const members = entry.lines.map((line) => line.member);
  const fixed = entry.lines.flatMap((line) => ('amount' in line ? [line] : []));
  const weighted = entry.lines.flatMap((line) => ('weight' in line ? [line] : []));
  const weights = new Set(weighted.map((line) => line.weight));
  // A member whose share comes out at 0 would be a line in error: such an entry opens on the shares it has.
  const allShared = effect.shares.length === entry.lines.length;
  if (fixed.length === 0 && weights.size === 1) {
    return { ...base, mode: 'equal', checked: members };
  }
  if (fixed.length > 0 && weighted.length === 0 && sameShares(computeEffect(operation.id, equalEntry(entry, effect.total)), effect)) {
    return { ...base, mode: 'equal', checked: members };
  }
  if (fixed.length === 0 && allShared) {
    return { ...base, mode: 'weights', checked: members, weights: Object.fromEntries(weighted.map((line) => [line.member, line.weight])) };
  }
  if (weighted.length > 0 && weights.size === 1 && allShared) {
    return { ...base, mode: 'amounts', checked: members, amounts: Object.fromEntries(fixed.map((line) => [line.member, centsToInput(line.amount)])) };
  }
  return {
    ...base,
    mode: 'amounts',
    checked: effect.shares.map((share) => share.member),
    amounts: Object.fromEntries(effect.shares.map((share) => [share.member, centsToInput(share.amount)])),
  };
}

/** The same members and total shared equally, as the form would save them. */
function equalEntry(entry: EntryV1, total: number): EntryV1 {
  return entryV1Schema.parse({
    version: 1,
    kind: entry.kind,
    payer: entry.payer,
    total,
    lines: entry.lines.map(({ member }) => ({ member, weight: 1 })),
  });
}

function sameShares(a: Effect, b: Effect): boolean {
  return JSON.stringify(a.shares) === JSON.stringify(b.shares);
}

/** Whether the form says something else than when it opened, what a person would lose by leaving it; only the values of the saved mode count. */
export function hasChanged(initial: FormState, state: FormState): boolean {
  const meaning = (form: FormState) => {
    const checked = form.checked.toSorted();
    const mode = form.kind === 'reimbursement' ? form.mode : savedMode(form);
    const lines =
      mode === 'weights' ? checked.map((member) => weightOf(form, member)) : mode === 'amounts' ? checked.map((member) => typedOf(form, member)) : [];
    return JSON.stringify([form.title, form.date, form.amount, form.payer, mode, checked, lines]);
  };
  return meaning(initial) !== meaning(state);
}

export type AmountError = 'required' | 'invalid' | 'zero';
/** What is wrong with the split as a whole; `over` and `unassigned` are those of the split's step, typed amounts above or under the total. */
export type SplitError = 'none_checked' | 'same_member' | 'too_large' | 'several_receivers' | 'over' | 'unassigned';

/** What keeps the line of one member of a customized split from being read: an empty amount without a total, unreadable, or a share of 0. */
export type LineError = 'missing' | 'invalid' | 'zero';

/** What is wrong with the form, field by field; `lines` gives the members whose line of the split's step is wrong, and why. */
export interface FormErrors {
  readonly title?: 'required' | 'too_long';
  readonly date?: 'invalid';
  readonly payer?: 'required';
  readonly amount?: AmountError;
  readonly split?: SplitError;
  readonly lines?: Readonly<Partial<Record<MemberId, LineError>>>;
}

/** Whether every error of the form is one of the split's step, which then shows them; the others are those of the expense itself. */
export function onlySplitErrors(errors: FormErrors): boolean {
  const keys = Object.keys(errors);
  return keys.length > 0 && keys.every((key) => key === 'lines' || (key === 'split' && (errors.split === 'over' || errors.split === 'unassigned')));
}

type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: FormErrors };

/** Cents of a typed amount, none when it is empty or cannot be read. */
export function typedCents(typed: string): number | undefined {
  const parsed = enteredAmountSchema.safeParse(typed);
  return parsed.success ? parsed.data : undefined;
}

/** Sum of the amounts typed for the members checked that can be read. */
export function typedSum(state: FormState): number {
  return state.checked.reduce((sum, member) => sum + (typedCents(typedOf(state, member)) ?? 0), 0);
}

/** The total typed, when it reads as more than 0. */
export function typedTotal(state: FormState): number | undefined {
  const total = typedCents(state.amount);
  return total === undefined || total === 0 ? undefined : total;
}

/**
 * The effect of the split as it stands, for what the split's step shows beside each line before the form reads: the typed amounts that read
 * fixed, the other members sharing what they leave of the total, or the shares of each weight. Computed as the saved entry is, so that every cent
 * shown is the one saved. None without a total to share, or when the typed amounts leave nothing to share out.
 */
export function provisionalEffect(state: FormState): Effect | undefined {
  const total = typedTotal(state);
  const payer = state.payer ?? state.checked[0];
  if (total === undefined || payer === undefined) {
    return undefined;
  }
  const lines =
    state.mode === 'weights'
      ? state.checked.map((member) => ({ member, weight: weightOf(state, member) }))
      : state.checked.flatMap((member): object[] => {
          const typed = typedOf(state, member);
          if (typed === '') {
            return [{ member, weight: 1 }];
          }
          // A line being typed (« 12, ») or at 0 is left out until it reads, the others keeping their shares.
          const amount = typedCents(typed) ?? 0;
          return amount > 0 ? [{ member, amount }] : [];
        });
  const entry = entryV1Schema.safeParse({ version: 1, kind: state.kind, payer, total, lines });
  return entry.success ? computeEffect(state.id, entry.data) : undefined;
}

/** Share of each member in an effect, 0 for those it leaves out. */
export function shareOf(effect: Effect | undefined, member: MemberId): number | undefined {
  return effect === undefined ? undefined : (effect.shares.find((share) => share.member === member)?.amount ?? 0);
}

/** The entry the form describes, or what keeps it from being one. */
export function readEntry(state: FormState): Read<EntryV1> {
  const errors: { payer?: 'required'; amount?: AmountError; split?: SplitError; lines?: Partial<Record<MemberId, LineError>> } = {};
  if (state.payer === undefined) {
    errors.payer = 'required';
  }
  const typedTotalText = state.amount.trim();
  const total = typedCents(typedTotalText);
  const mode = state.kind === 'reimbursement' ? 'reimbursement' : savedMode(state);
  // Only a split whose every amount is typed may leave the total empty: it is their sum (docs/decisions/saisie-par-montants.md).
  if (mode !== 'amounts' || typedTotalText !== '') {
    if (typedTotalText === '') {
      errors.amount = 'required';
    } else if (total === undefined) {
      errors.amount = 'invalid';
    } else if (total === 0) {
      errors.amount = 'zero';
    }
  }
  if (mode !== 'reimbursement' && state.checked.length === 0) {
    errors.split = 'none_checked';
  }
  let lines: readonly object[] = [];
  let withTotal = true;
  if (mode === 'reimbursement') {
    withTotal = false;
    const [receiver, ...others] = state.checked;
    if (others.length > 0) {
      // A reimbursement to several members, from another client: one total cannot say what each received.
      errors.split = 'several_receivers';
    } else if (receiver === undefined) {
      errors.split = 'none_checked';
    } else if (receiver === state.payer) {
      errors.split = 'same_member';
    } else {
      // Without a readable total the amount error stops the entry below.
      lines = [{ member: receiver, amount: total }];
    }
  } else if (mode === 'equal') {
    lines = state.checked.map((member) => ({ member, weight: 1 }));
  } else if (mode === 'weights') {
    lines = state.checked.map((member) => ({ member, weight: weightOf(state, member) }));
    const lineErrors = zeroShares(state, state.checked);
    if (lineErrors !== undefined) {
      errors.lines = lineErrors;
    }
  } else {
    // A total typed but in error says nothing yet of what the lines leave to share.
    const read = readAmounts(state, typedTotalText === '' ? 'none' : errors.amount === undefined && total !== undefined ? total : 'unread');
    lines = read.lines;
    withTotal = read.withTotal;
    if (read.split !== undefined) {
      errors.split = read.split;
    }
    if (Object.keys(read.lineErrors).length > 0) {
      errors.lines = read.lineErrors;
    }
  }
  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  const entry = entryV1Schema.safeParse({ version: 1, kind: state.kind, payer: state.payer, ...(withTotal ? { total } : {}), lines });
  // What the fields allow and the schema refuses: a sum of amounts above the largest total.
  return entry.success ? { ok: true, value: entry.data } : { ok: false, errors: { split: 'too_large' } };
}

/** The lines of members among `open` whose share comes out at 0, which the effect would silently leave out. */
function zeroShares(state: FormState, open: readonly MemberId[]): Partial<Record<MemberId, LineError>> | undefined {
  const effect = provisionalEffect(state);
  const zero = open.filter((member) => shareOf(effect, member) === 0);
  return effect === undefined || zero.length === 0 ? undefined : Object.fromEntries(zero.map((member) => [member, 'zero' as const]));
}

/**
 * The lines of a split by amounts: each amount typed fixed, each member without one sharing equally what they leave of `total`. Without a total,
 * every line must be typed; with one, typed amounts must not go over it, nor leave a part of it to nobody.
 */
function readAmounts(
  state: FormState,
  total: number | 'none' | 'unread',
): { lines: object[]; withTotal: boolean; split?: SplitError; lineErrors: Partial<Record<MemberId, LineError>> } {
  const lineErrors: Partial<Record<MemberId, LineError>> = {};
  const fixed: { member: MemberId; amount: number }[] = [];
  const open: MemberId[] = [];
  for (const member of state.checked) {
    const typed = typedOf(state, member);
    const amount = typedCents(typed);
    if (typed === '') {
      open.push(member);
    } else if (amount === undefined) {
      lineErrors[member] = 'invalid';
    } else if (amount === 0) {
      lineErrors[member] = 'zero';
    } else {
      fixed.push({ member, amount });
    }
  }
  if (total === 'unread') {
    return { lines: fixed, withTotal: false, lineErrors };
  }
  if (total === 'none') {
    for (const member of open) {
      lineErrors[member] = 'missing';
    }
    return { lines: fixed, withTotal: false, lineErrors };
  }
  const sum = fixed.reduce((result, line) => result + line.amount, 0);
  const allRead = Object.keys(lineErrors).length === 0;
  if (open.length === 0) {
    const split = !allRead || sum === total ? undefined : sum > total ? 'over' : 'unassigned';
    // Fixed amounts alone: the total is their sum, as an import writes it.
    return { lines: fixed, withTotal: false, ...(split === undefined ? {} : { split }), lineErrors };
  }
  if (sum > total) {
    return { lines: [], withTotal: true, split: 'over', lineErrors };
  }
  const zero = sum === total ? Object.fromEntries(open.map((member) => [member, 'zero' as const])) : zeroShares(state, open);
  return { lines: [...fixed, ...open.map((member) => ({ member, weight: 1 }))], withTotal: true, lineErrors: { ...lineErrors, ...zero } };
}

/**
 * What an equal split says next to “For whom”: each share, `low` and `high` differing by the leftover cent. None for a customized split, or while
 * the shares or the total cannot be read.
 */
export function eachShare(state: FormState): { readonly low: number; readonly high: number } | undefined {
  const shares = savedMode(state) === 'equal' ? previewEffect(state)?.shares : undefined;
  if (shares === undefined) {
    return undefined;
  }
  const amounts = shares.map((share) => share.amount);
  // A total under one cent each leaves some members a share of 0, which the effect leaves out.
  const low = shares.length < state.checked.length ? 0 : Math.min(...amounts);
  return { low, high: Math.max(...amounts) };
}

/** Effect of the form as it stands, to preview each share before saving; none while the form is not an entry. */
export function previewEffect(state: FormState): Effect | undefined {
  const entry = readEntry(state);
  return entry.ok ? computeEffect(state.id, entry.value) : undefined;
}

/** The revision to send: a new `revisionId` for each send, the author being who I am. */
export function readForm(state: FormState, { revisionId, author }: { revisionId: RevisionId; author: MemberId }): Read<Operation> {
  const entry = readEntry(state);
  const title = operationTitleSchema.safeParse(state.title.trim());
  const operation = operationSchema.safeParse({
    id: state.id,
    revisionId,
    title: title.data,
    date: state.date,
    author,
    ...(state.emoji === undefined ? {} : { emoji: state.emoji }),
    entry: entry.ok ? entry.value : undefined,
  });
  if (entry.ok && operation.success) {
    return { ok: true, value: operation.data };
  }
  // The day comes from a date field: empty, or refused by the schema (a day that does not exist).
  const dateValid = operationSchema.safeParse({ id: state.id, revisionId, title: 'x', date: state.date, deleted: true }).success;
  const errors: FormErrors = {
    ...(entry.ok ? {} : entry.errors),
    ...(title.success ? {} : { title: state.title.trim() === '' ? 'required' : 'too_long' }),
    ...(dateValid ? {} : { date: 'invalid' }),
  };
  return { ok: false, errors };
}

/** The revision that deletes an operation, keeping its title and day so that the deletion reads like any change. */
export function deletionOf(
  operation: Pick<OperationView, 'id' | 'title' | 'date'>,
  { revisionId, author }: { revisionId: RevisionId; author: MemberId },
): Operation {
  return operationSchema.parse({ id: operation.id, revisionId, title: operation.title, date: operation.date, author, deleted: true });
}
