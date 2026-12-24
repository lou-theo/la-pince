import {
  computeEffect,
  entryV1Schema,
  followsRefund,
  type MemberId,
  memberIdSchema,
  type OperationId,
  operationIdSchema,
  type RefundedExpense,
  refundMembers,
  refundShares,
  type Share,
} from '@la-pince/core';
import { z } from 'zod';

import { type SavedReceiptAction, savedReceiptReducer } from './captureViewer.ts';
import type { OperationView } from './group.ts';
import { normalized } from './listFilter.ts';
import { centsToInput } from './money.ts';
import {
  amountEntered,
  discountsSum,
  editForm,
  type FormState,
  hasChanged,
  isCustomized,
  newExpense,
  payersOf,
  payersTotal,
  typedTotal,
} from './operationForm.ts';
import { leftToRefund, proposedReceiver, refundedExpense, refundedTotal, refundsOf } from './refund.ts';

/** What the form of an income knows beyond what it saves: what choosing an expense may fill, and whether the split is that of the expense. */
export interface IncomeDraft {
  /** Who I am: whom a new income goes back to once no expense is chosen. */
  readonly me: MemberId;
  /** Whether the income is already saved: taking the expense off then leaves every field as it is. */
  readonly saved: boolean;
  /** Whether who received it (always, once saved), and who it is for, were filled by the person: an expense chosen then leaves them. */
  readonly payerTouched: boolean;
  readonly splitTouched: boolean;
  /** The title an expense chosen wrote: still there, another expense replaces it. */
  readonly filledTitle?: string | undefined;
  /** The start of a title that the expense chosen completed, which comes back once the expense is taken off. */
  readonly startedTitle?: string | undefined;
  /** The split is that of the expense, worked out again at each amount (`resolveIncome`), until it is touched. */
  readonly follows: boolean;
  /** Whether the shares saved, kept as they are, are no longer those of the expense, changed on another phone while the form is open. */
  readonly apart?: boolean;
  /** The expense as it was when chosen, which stands for it if it leaves the group while the form is open. */
  readonly expense?: ChosenExpense | undefined;
  /** The amount and the shares saved, which stand as they are until the amount changes. */
  readonly kept?: { readonly amount: number; readonly shares: readonly Share[] } | undefined;
  /** The amount received, when the split typed as the person's own wrote a higher one over it for a share below zero (`typedShares`). */
  readonly raised?: { readonly to: string; readonly received: string } | undefined;
}

/** An expense chosen for an income. */
export interface ChosenExpense {
  readonly id: OperationId;
  readonly title: string;
  readonly receiver: MemberId;
  readonly refunded: RefundedExpense;
}

type OwnSplit = Pick<FormState, 'amount' | 'mode' | 'checked' | 'amounts' | 'weights' | 'items'>;

export type IncomeAction =
  | { readonly type: 'link'; readonly expense: ChosenExpense }
  /** `follow`: « Répartir comme « Chalet » ». */
  | { readonly type: 'unlink' | 'follow' }
  /** The split leaves that of the expense for these fields, about to be changed. */
  | { readonly type: 'ownSplit'; readonly split: OwnSplit };

export type OperationFormAction = SavedReceiptAction | IncomeAction;

/** The expense as an income chooses it, `income` being left out of what it already gave back. */
export function chosenExpense(operations: readonly OperationView[], expense: OperationView, income: OperationId, me: MemberId): ChosenExpense {
  return {
    id: expense.id,
    title: expense.title,
    receiver: proposedReceiver(expense, me),
    refunded: refundedExpense(operations, expense, income),
  };
}

/** The fields an expense and an income both have, passed from the form of one to that of the other when the type changes. */
const carriedSchema = z.object({
  title: z.string(),
  date: z.string(),
  amount: z.string(),
  payer: memberIdSchema.optional(),
  coPayers: z.array(z.object({ member: memberIdSchema, amount: z.string() })),
  checked: z.array(memberIdSchema),
  /** From the sheet of an expense: that expense, and whether who received the money was chosen there. */
  refund: z.object({ expense: operationIdSchema, receiverTouched: z.boolean() }).optional(),
});
export type CarriedFields = z.infer<typeof carriedSchema>;

/** The amount as typed, or the sum of those typed for each when it is left empty. */
function typedAmount(state: FormState): string {
  const entered = state.amount.trim() === '' ? amountEntered(state) : undefined;
  return entered === undefined ? state.amount : centsToInput(entered);
}

/**
 * The amount received, for a split without its discounts: a share below zero is typed as one, off an amount entered above what was received, which
 * stays the same once the discount goes.
 */
export function receivedAmount(state: FormState): string {
  const received = discountsSum(state) > 0 ? payersTotal(state) : undefined;
  return received === undefined || received <= 0 ? typedAmount(state) : centsToInput(received);
}

/** The fields to pass, the amount left empty being the sum of those typed. */
export function carriedFields(state: FormState): CarriedFields {
  const { title, date, payer, coPayers, checked } = state;
  return {
    title,
    date,
    amount: state.kind === 'income' ? receivedAmount(state) : typedAmount(state),
    ...(payer === undefined ? {} : { payer }),
    coPayers: [...coPayers],
    checked: [...checked],
  };
}

/** What a reimbursement passes to the form of an expense or an income: its amount alone when it reads, every other field that of a new expense. */
export function amountCarried(state: FormState, { me, today }: { me: MemberId; today: string }): CarriedFields {
  const amount = typedTotal(state);
  return carriedFields({ ...newExpense({ id: state.id, me, today }), amount: amount === undefined ? '' : centsToInput(amount) });
}

/** The fields passed by the form left, read from the history of the browser, which any page of the site may have written: none unless they read. */
export function readCarried(value: unknown): CarriedFields | undefined {
  const parsed = z.object({ carried: carriedSchema }).safeParse(value);
  return parsed.success ? parsed.data.carried : undefined;
}

/** A form just opened with the fields passed in place of its own. */
export function withCarried(state: FormState, carried: CarriedFields | undefined): FormState {
  if (carried === undefined) {
    return state;
  }
  const { title, date, amount, payer, coPayers, checked } = carried;
  return { ...state, title, date, amount, payer, coPayers, checked };
}

/** Whether changing the type loses something typed since `opened`: of the split only its members pass, and neither the emoji, the tags nor the expense chosen. */
export const losesByCarrying = (state: FormState, opened: FormState): boolean =>
  isCustomized(state) ||
  hasChanged(opened, {
    ...state,
    title: opened.title,
    date: opened.date,
    payer: opened.payer,
    coPayers: opened.coPayers,
    ...equalSplit(opened),
  });

/**
 * A new income: received by who I am, for me alone at first, as an expense; on the expense whose sheet passed the fields, split as it. Deleted since,
 * that expense stays the one it gives money back on.
 */
export function newIncome(
  fields: { id: OperationId; me: MemberId; today: string },
  carried?: CarriedFields,
  operations: readonly OperationView[] = [],
): FormState {
  const { me } = fields;
  const { refund } = carried ?? {};
  const state = withCarried({ ...newExpense(fields), kind: 'income' }, carried);
  const opened: FormState = {
    ...state,
    ...(refund === undefined ? {} : { refundOf: refund.expense }),
    income: {
      me,
      saved: false,
      payerTouched: refund?.receiverTouched ?? !onlyOne(payersOf(state), me),
      splitTouched: !onlyOne(state.checked, me),
      follows: false,
    },
  };
  const expense = operations.find((operation) => operation.id === refund?.expense && operation.kind === 'expense');
  return expense === undefined ? opened : operationFormReducer(opened, { type: 'link', expense: chosenExpense(operations, expense, fields.id, me) });
}

/**
 * The income the sheet of an expense gives money back with, as it shows and saves: what the sheet holds, on the expense as the group has it now, so
 * that its title, who paid it and its shares follow a change read meanwhile; `whole`, of all that is left to give back.
 */
export function resolveRefund(
  held: FormState,
  operations: readonly OperationView[],
  { expense, me, whole }: { readonly expense: OperationView; readonly me: MemberId; readonly whole: boolean },
): FormState {
  const left = leftToRefund(expense, refundedTotal(refundsOf(operations, expense.id, held.id)));
  const linked = operationFormReducer(held, { type: 'link', expense: chosenExpense(operations, expense, held.id, me) });
  return resolveIncome(whole ? { ...linked, amount: left === 0 ? '' : centsToInput(left) } : linked, operations);
}

/** The fields the sheet of an expense passes to the form of an income, « Répartir autrement »: the split is left to that form, which takes the expense's. */
export const refundFields = (state: FormState, expense: OperationId, me: MemberId): CarriedFields => ({
  ...carriedFields(state),
  title: '',
  checked: [me],
  refund: { expense, receiverTouched: state.income?.payerTouched === true },
});

const onlyOne = (members: readonly MemberId[], member: MemberId | undefined) => members.length === 1 && members[0] === member;

/**
 * The form of an income to modify. Its split follows that of its expense when it is what the rule gives, to the cent, said as the form writes it: one
 * typed otherwise (a separate amount, uneven weights) stays the person's own, following the expense forgetting it. Who it is for counts as filled by the
 * person unless it is what the form would have put there; who received it always does, the group having read that name.
 */
export function editIncome(operation: OperationView, operations: readonly OperationView[], me: MemberId): FormState {
  const form = editForm(operation);
  const { id, effect, author = me } = operation;
  const linked = operations.find((candidate) => candidate.id === operation.refundOf && candidate.kind === 'expense');
  const expense = linked === undefined ? undefined : chosenExpense(operations, linked, id, author);
  const asWritten = !isCustomized(form) || !hasChanged(form, { ...form, ...typedShares({ ...form, shares: effect.shares }) });
  const follows = expense !== undefined && asWritten && followsRefund(effect.shares, id, effect.total, expense.refunded);
  return {
    ...form,
    // The amount received, not the one entered: with a share below zero, the entry holds the sum of the others, a discount taking the rest off. That
    // discount is the one the rule writes, not typed by the person.
    ...(follows ? equalSplit({ ...form, amount: centsToInput(effect.total) }) : {}),
    income: {
      me,
      saved: true,
      payerTouched: true,
      splitTouched: !follows && !(operation.refundOf === undefined && onlyOne(form.checked, author) && form.items.length === 0),
      filledTitle: expense?.title === operation.title ? operation.title : undefined,
      follows,
      expense,
      kept: follows ? { amount: effect.total, shares: effect.shares } : undefined,
    },
  };
}

const PAYER_ACTIONS: ReadonlySet<string> = new Set(['payer', 'togglePayer', 'coPayerAmount']);

/** The actions that change the split, and what each starts from while the split is that of the expense: equal shares, or the amounts shown. */
const SPLIT_ACTIONS: ReadonlyMap<string, 'equal' | 'typed'> = new Map([
  ['toggle', 'equal'],
  ['checkAll', 'equal'],
  ['uncheckAll', 'equal'],
  ['equalize', 'equal'],
  ['release', 'typed'],
  ['memberAmount', 'typed'],
  ['memberWeight', 'typed'],
  ['weight', 'typed'],
  ['item', 'typed'],
  ['removeItem', 'typed'],
  ['shareRest', 'typed'],
]);

const isIncomeAction = (action: OperationFormAction): action is IncomeAction =>
  action.type === 'link' || action.type === 'unlink' || action.type === 'follow' || action.type === 'ownSplit';

/** What `savedReceiptReducer` does, and on an income the expense chosen with what it fills: a field the person filled stays as it is. */
export function operationFormReducer(state: FormState, action: OperationFormAction): FormState {
  const { income } = state;
  if (isIncomeAction(action)) {
    return income === undefined ? state : incomeReducer(state, income, action);
  }
  const next = savedReceiptReducer(income !== undefined && action.type === 'equalize' ? { ...state, amount: receivedAmount(state) } : state, action);
  return income === undefined
    ? next
    : {
        ...next,
        income: {
          ...income,
          payerTouched: income.payerTouched || PAYER_ACTIONS.has(action.type),
          splitTouched: income.splitTouched || SPLIT_ACTIONS.has(action.type),
          raised: action.type === 'amount' ? undefined : income.raised,
        },
      };
}

function incomeReducer(state: FormState, income: IncomeDraft, action: IncomeAction): FormState {
  switch (action.type) {
    case 'link':
      return withExpense(state, income, action.expense);
    case 'unlink':
      return withoutExpense(state, income);
    case 'follow':
      // The split left is forgotten, not only hidden: it would come back once the expense is taken off.
      return {
        ...state,
        ...equalSplit({ ...state, amount: receivedAmount(state) }),
        income: { ...income, follows: true, splitTouched: false, kept: undefined, raised: undefined },
      };
    case 'ownSplit':
      return {
        ...state,
        ...action.split,
        income: {
          ...income,
          follows: false,
          splitTouched: true,
          raised: action.split.amount === state.amount ? undefined : { to: action.split.amount, received: state.amount },
        },
      };
  }
}

/** Whether the title is still empty, or the one an expense chosen wrote. */
const titleFree = (state: FormState, income: IncomeDraft) => state.title.trim() === '' || state.title === income.filledTitle;

/** Whether the title is only the start of `whole`, case and accents aside. */
function startsTitle(title: string, whole: string): boolean {
  const [typed, full] = [normalized(title), normalized(whole)];
  return typed !== full && full.startsWith(typed);
}

function withExpense(state: FormState, income: IncomeDraft, expense: ChosenExpense): FormState {
  const free = titleFree(state, income);
  const titled = free || startsTitle(state.title, expense.title);
  return {
    ...state,
    refundOf: expense.id,
    ...(titled ? { title: expense.title } : {}),
    ...(income.payerTouched ? {} : { payer: expense.receiver, coPayers: [] }),
    income: {
      ...income,
      expense,
      filledTitle: titled ? expense.title : undefined,
      startedTitle: free ? income.startedTitle : titled ? state.title : undefined,
      follows: !income.splitTouched,
      kept: undefined,
    },
  };
}

function withoutExpense(state: FormState, income: IncomeDraft): FormState {
  const alone: IncomeDraft = { ...income, expense: undefined, filledTitle: undefined, startedTitle: undefined, follows: false, kept: undefined };
  const started = state.title === income.filledTitle ? income.startedTitle : undefined;
  if (income.saved) {
    return { ...state, refundOf: undefined, title: started ?? state.title, income: alone };
  }
  return {
    ...state,
    refundOf: undefined,
    ...(titleFree(state, income) ? { title: started ?? '' } : {}),
    ...(income.payerTouched ? {} : { payer: income.me, coPayers: [] }),
    ...(income.splitTouched ? {} : { checked: [income.me] }),
    income: alone,
  };
}

/**
 * The form as it shows and saves: while the split is that of the expense, its members and, once the amount reads, the share of each, worked out from
 * what the group counts now. Any other form as it is.
 */
export function resolveIncome(state: FormState, operations: readonly OperationView[]): FormState {
  const { income } = state;
  if (income?.expense === undefined || !income.follows) {
    return state;
  }
  const live = operations.find((operation) => operation.id === income.expense?.id);
  const refunded = live === undefined ? income.expense.refunded : refundedExpense(operations, live, state.id);
  const amount = typedTotal(state);
  // A change of the expense read meanwhile moves no income already saved: only a new amount, or the person, does.
  const kept = income.kept?.amount === amount ? income.kept?.shares : undefined;
  const shares = kept ?? (amount === undefined ? undefined : refundShares(state.id, amount, refunded));
  const apart = kept !== undefined && amount !== undefined && !followsRefund(kept, state.id, amount, refunded);
  // Beyond what is left, every member of the expense gets a share again, one wholly given back included.
  const concerned = new Set([...(apart ? [] : refundMembers(refunded)), ...(shares ?? []).map((share) => share.member)]);
  return {
    ...state,
    mode: 'equal',
    checked: [...concerned],
    amounts: {},
    weights: {},
    items: [],
    ...(shares === undefined ? {} : { shares }),
    income: { ...income, apart },
  };
}

/** The split of the expense typed as the person's own: each share an amount, one below zero a discount of its member, out of the amount received. */
export function typedShares(state: FormState): OwnSplit {
  const { shares = [], checked } = state;
  const positive = shares.filter((share) => share.amount > 0);
  const owed = shares.filter((share) => share.amount < 0);
  return {
    amount: owed.length === 0 ? state.amount : centsToInput(positive.reduce((sum, share) => sum + share.amount, 0)),
    mode: 'amounts',
    checked: shares.length === 0 ? checked : shares.map((share) => share.member),
    amounts: Object.fromEntries(positive.map((share) => [share.member, centsToInput(share.amount)])),
    weights: {},
    items: owed.map((share) => ({ label: '', amount: centsToInput(Math.abs(share.amount)), members: [share.member], discount: true })),
  };
}

/** The form as the split's step shows it: the split of the expense as amounts typed, which stays that of the expense until one is changed. */
export const splitStepState = (state: FormState): FormState =>
  state.income?.follows === true ? { ...state, ...typedShares(state), shares: undefined } : state;

const equalSplit = ({ amount, checked }: FormState): OwnSplit => ({ amount, mode: 'equal', checked, amounts: {}, weights: {}, items: [] });

/**
 * What the button of the first step adds: equal shares, whatever the split's step holds, which stays in the form for whoever goes back to it. The amount
 * is the one typed, the sum of the amounts typed when it is left empty. An income split as its expense stays so, that split being the one its form
 * chose, and an expense to complete keeps what everyone answered.
 */
export function addedEqually(state: FormState): FormState {
  if (state.toComplete === true || state.income?.follows === true) {
    return state;
  }
  const raised = state.income?.raised;
  return { ...state, ...equalSplit({ ...state, amount: raised?.to === state.amount ? raised.received : typedAmount(state) }) };
}

/** The same shares as the person's own split: equal ones when an equal split gives them to the cent, else typed. */
function sameShares(state: FormState): OwnSplit {
  const { shares, payer, checked } = state;
  const entry = entryV1Schema.safeParse({
    version: 1,
    kind: 'income',
    payer,
    total: typedTotal(state),
    lines: checked.map((member) => ({ member, weight: 1 })),
  });
  const equal = entry.success && JSON.stringify(computeEffect(state.id, entry.data).shares) === JSON.stringify(shares);
  return shares === undefined || equal ? equalSplit(state) : typedShares(state);
}

/**
 * What to dispatch for an action on a form `state` as shown (`resolveIncome`). While its split is that of the expense, a touch on the avatars shares
 * equally from the members shown, and a change in the split's step starts from the amounts shown there; opening the step changes nothing. The
 * expense taken off an income already saved leaves its shares as they are.
 */
export function incomeActions(state: FormState, action: OperationFormAction): OperationFormAction[] {
  if (state.income?.follows !== true) {
    return [action];
  }
  if (action.type === 'unlink') {
    return state.income.saved ? [{ type: 'ownSplit', split: sameShares(state) }, action] : [action];
  }
  if (action.type === 'tab') {
    return action.mode === 'amounts' ? [] : [{ type: 'ownSplit', split: typedShares(state) }, action];
  }
  const start = SPLIT_ACTIONS.get(action.type);
  return start === undefined ? [action] : [{ type: 'ownSplit', split: start === 'equal' ? equalSplit(state) : typedShares(state) }, action];
}
