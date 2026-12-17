import {
  type Captures,
  type Cents,
  completedEntry,
  type Completion,
  completionOf,
  computeEffect,
  type CoPayer,
  coPayersOf,
  type Effect,
  type Emoji,
  enteredAmountSchema,
  type Entry,
  type EntryItem,
  entryV1Schema,
  entryV2Schema,
  type EntryV3,
  entryV3Schema,
  type FullEntry,
  incomeEntry,
  type ItemId,
  itemIdSchema,
  itemsOf,
  type Kind,
  MAX_ENTRY_ITEMS,
  MAX_WEIGHT_HUNDREDTHS,
  type MemberId,
  type Operation,
  type OperationId,
  operationSchema,
  operationTitleSchema,
  type RevisionId,
  type Share,
} from '@la-pince/core';

import { type AnswerStart, enteredAmount, isToComplete, type OperationView, type ShownOperation, type WaitingExpense } from './group.ts';
import type { IncomeDraft } from './incomeForm.ts';
import { centsToInput } from './money.ts';
import { revisionTagsOf, type TagChoices } from './tagForm.ts';

/**
 * How an expense is split: the same share for each member checked; amounts typed for some members, the others sharing what is left equally; or
 * a number of shares (a weight) for each member. `amounts` and `weights` are the two tabs of the split's step; one with nothing customized (no
 * amount typed, the same weight for all, no separate amount) saves as an equal split.
 */
export type SplitMode = 'equal' | 'amounts' | 'weights';

/**
 * A separate amount as typed in its sheet (a bottle for three): taken out of the total and shared equally between its members. A discount (a promo
 * code) is typed above zero too: saved below zero, it comes off its members' shares and off what was paid, never off the total.
 */
export interface ItemDraft {
  /** The identifier of the saved separate amount opened, written again with it whatever changes; absent for one added here (`withItemIds`). */
  readonly id?: ItemId;
  /** Common costs: as the separate amount opened says, a fee read on a receipt, or what « Partager à N » shared; not saved on a discount nor without anyone. */
  readonly common?: true;
  /** What it is, optional: empty or spaces only, it is saved without a label. */
  readonly label: string;
  /** What it holds beyond its label (the choices of a dish), optional as the label; absent, none typed. */
  readonly description?: string;
  readonly amount: string;
  /** Among the members checked: unchecking a member takes them out of every separate amount. */
  readonly members: readonly MemberId[];
  /** A discount rather than an amount to pay; absent, an amount to pay. */
  readonly discount?: boolean;
  /** Read on the captures of a receipt (`ticketImport.ts`), never saved; absent, typed by hand. */
  readonly read?: ReadMark;
}

/** Where a line of a receipt was read: a capture, by the key the import gives it, and a row of that capture's reading. */
export interface ReadSource {
  readonly capture: string;
  readonly row: number;
}

/** What tells a separate amount read on a receipt: the list of the order it comes from, where it was read, and whether it was retouched. */
export interface ReadMark {
  readonly list: 'dishes' | 'fees' | 'discounts';
  readonly sources: readonly ReadSource[];
  /** Its rank among the separate amounts of its line, a dish ordered N times giving N whose cents may differ by one. */
  readonly unit: number;
  /** The amount read, in cents: the amount typed is compared with it to tell a discount changed by hand, and it comes off the amount read when it leaves. */
  readonly amount: number;
  /** Opened or changed in its sheet: a new reading keeps it as it is, and a fee or a discount no longer follows the members checked. */
  readonly touched: boolean;
  /** A separate amount typed that a capture added to a saved expense took as its line: typed again, not taken out, once that capture leaves. */
  readonly adopted?: true;
}

/** What the reading of a receipt put in the form (`ticketImport.ts`), never saved. */
export interface ReceiptFill {
  /** The title, day and amount as a reading wrote them: a field that still says so takes what a later reading reads. */
  readonly title?: string;
  readonly date?: string;
  readonly amount?: string;
  /**
   * The amount the import set to keep what was paid once a read discount changed by hand left the form (decision of the import, point 13): no
   * reading replaces it, only the read discounts that come, leave or change move it. Never with `amount`.
   */
  readonly ownAmount?: string;
  /** The amount of the order read, before discounts; absent without a total read. */
  readonly orderAmount?: number;
  /** Read lines taken out by hand: a later reading does not bring them back. */
  readonly dismissed: readonly ReadMark[];
}

/** A payer beside the first, with the amount typed for them; the first payer pays what they leave of the total. */
export interface CoPayerDraft {
  readonly member: MemberId;
  readonly amount: string;
}

/** What the form of an expense or a reimbursement holds, as typed: amounts stay strings until the form is read. */
export interface FormState {
  /** Fixed when the form opens: the leftover cent of a split depends on it, so the preview shows what will be saved. */
  readonly id: OperationId;
  readonly kind: Kind;
  /**
   * An expense opened to complete (`editWaiting`), until it is saved: what nobody gave stays missing instead of being shared, a separate amount may be
   * for nobody, and its split is always by amounts (docs/decisions/depense-a-completer.md).
   */
  readonly toComplete?: true;
  /** The version opened, which the revision saved says it starts from: that one whatever the phone receives meanwhile (`RevisionView.answerStart`). */
  readonly basedOn?: AnswerStart | undefined;
  readonly title: string;
  readonly date: string;
  /** Total of the expense or of the reimbursement; may stay empty when every member's amount is typed. */
  readonly amount: string;
  /** Who paid the expense or gives the reimbursement; none on a reimbursement opened from who receives it, until it is chosen. */
  readonly payer: MemberId | undefined;
  /** The other payers of an expense, in their order, each at the amount typed; empty with a single payer, and always without one. */
  readonly coPayers: readonly CoPayerDraft[];
  readonly mode: SplitMode;
  /** Members of the split, whatever its mode; for a reimbursement, the single member who receives it. */
  readonly checked: readonly MemberId[];
  /** Amount typed for members of a split by amounts, fixed; a member without one shares what is left. Only those of the members checked count. */
  readonly amounts: Readonly<Record<MemberId, string>>;
  /**
   * Number of shares of members of a split by shares, as typed (« 1,5 »); a member without one has 1. Each tab keeps its own values, only the active
   * one counts.
   */
  readonly weights: Readonly<Record<MemberId, string>>;
  /** Separate amounts, common to both tabs, in their order: the order is saved, as the order of the entry's items. */
  readonly items: readonly ItemDraft[];
  /** The emoji chosen, or that of the operation opened; without one, the form saves the first emoji its title suggests (`emojiRows`). */
  readonly emoji?: Emoji;
  /** Captures of the receipt of the operation opened, saved again as they are: a change by anyone keeps them, without their bytes. */
  readonly captures?: Captures;
  /** During an import of a receipt, what its reading filled. */
  readonly receipt?: ReceiptFill;
  /** The tags touched, by type, or those of the expense opened as written (`tagForm.ts`); absent for none. */
  readonly tags?: TagChoices;
  /** On an income, the expense it gives money back on. */
  readonly refundOf?: OperationId | undefined;
  /** On an income, what its form knows beyond what it saves (`incomeForm.ts`). */
  readonly income?: IncomeDraft;
  /** The shares of an income split as its expense, saved as they are in place of an equal split between the members checked (`resolveIncome`). */
  readonly shares?: readonly Share[] | undefined;
}

export type FormAction =
  | { readonly type: 'title' | 'date' | 'amount'; readonly value: string }
  | { readonly type: 'payer' | 'togglePayer' | 'toggle' | 'receiver' | 'release'; readonly member: MemberId }
  | { readonly type: 'coPayerAmount'; readonly member: MemberId; readonly value: string }
  | { readonly type: 'tab'; readonly mode: 'amounts' | 'weights' }
  | { readonly type: 'checkAll'; readonly members: readonly MemberId[] }
  | { readonly type: 'uncheckAll' | 'equalize' | 'shareRest' | 'giveRest' }
  | { readonly type: 'memberAmount' | 'memberWeight'; readonly member: MemberId; readonly value: string }
  | { readonly type: 'weight'; readonly member: MemberId; readonly step: 1 | -1 }
  /** A separate amount added at the end, or the one at `index` replaced, keeping its rank. */
  | { readonly type: 'item'; readonly index: number | undefined; readonly item: ItemDraft }
  | { readonly type: 'removeItem'; readonly index: number }
  | { readonly type: 'emoji'; readonly emoji: Emoji }
  | { readonly type: 'tags'; readonly tags: TagChoices };

const without = <T>(record: Readonly<Record<MemberId, T>>, member: MemberId) =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== member)) as Record<MemberId, T>;

const ONE_SHARE = 100;

/** On an expense to complete, the common costs shared between everyone checked, to share with those who are `added` too; with nobody checked, none was. */
const commonWith = (state: FormState, added: readonly MemberId[]): readonly ItemDraft[] =>
  state.toComplete !== true || state.checked.length === 0
    ? state.items
    : state.items.map((item) =>
        item.common === true && item.discount !== true && state.checked.every((member) => item.members.includes(member))
          ? { ...item, members: [...item.members, ...added] }
          : item,
      );

export function formReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case 'title':
    case 'date':
    case 'amount':
      return { ...state, [action.type]: action.value };
    case 'emoji':
      return { ...state, emoji: action.emoji };
    case 'tags':
      return { ...state, tags: action.tags };
    case 'payer':
      return { ...state, payer: action.member, coPayers: [] };
    case 'togglePayer': {
      // Several payers: the first pays the rest. Taken out, the next becomes the first and pays the rest in turn, their typed amount dropped; the
      // last one taken out leaves nobody, which « Choisir » says.
      if (action.member === state.payer) {
        const [next, ...others] = state.coPayers;
        return { ...state, payer: next?.member, coPayers: others };
      }
      if (state.coPayers.some((coPayer) => coPayer.member === action.member)) {
        return { ...state, coPayers: state.coPayers.filter((coPayer) => coPayer.member !== action.member) };
      }
      return state.payer === undefined
        ? { ...state, payer: action.member }
        : { ...state, coPayers: [...state.coPayers, { member: action.member, amount: '' }] };
    }
    case 'coPayerAmount':
      return {
        ...state,
        coPayers: state.coPayers.map((coPayer) => (coPayer.member === action.member ? { ...coPayer, amount: action.value } : coPayer)),
      };
    case 'toggle': {
      if (!state.checked.includes(action.member)) {
        return { ...state, checked: [...state.checked, action.member], items: commonWith(state, [action.member]) };
      }
      // A member taken out of the split comes back with an empty line and one share; they leave the separate amounts too, one left without anyone
      // staying in error rather than going away unsaid.
      return {
        ...state,
        checked: state.checked.filter((member) => member !== action.member),
        amounts: without(state.amounts, action.member),
        weights: without(state.weights, action.member),
        items: state.items.map((item) => ({ ...item, members: item.members.filter((member) => member !== action.member) })),
      };
    }
    case 'receiver':
      return { ...state, checked: [action.member] };
    case 'release':
      return { ...state, amounts: without(state.amounts, action.member) };
    case 'tab':
      return state.toComplete === true ? state : { ...state, mode: action.mode };
    case 'checkAll':
      return {
        ...state,
        checked: [...action.members],
        items: commonWith(
          state,
          action.members.filter((member) => !state.checked.includes(member)),
        ),
      };
    case 'uncheckAll':
      return { ...state, checked: [], amounts: {}, weights: {}, items: state.items.map((item) => ({ ...item, members: [] })) };
    case 'equalize':
      // It would erase what everyone answered.
      return state.toComplete === true ? state : { ...state, mode: 'equal', amounts: {}, weights: {}, items: [] };
    case 'memberAmount':
      return { ...state, amounts: { ...state.amounts, [action.member]: action.value } };
    case 'memberWeight':
      return { ...state, weights: { ...state.weights, [action.member]: action.value } };
    case 'weight': {
      // The minus stops at one share (1,5 goes down to 1): a member at none would be a line at 0, an error; leaving the split is unchecking them.
      // Half a share is typed. A number that cannot be read starts again from one share.
      const current = weightHundredthsOf(state, action.member) ?? ONE_SHARE;
      const next = action.step > 0 ? Math.min(MAX_WEIGHT_HUNDREDTHS, current + ONE_SHARE) : Math.max(ONE_SHARE, current - ONE_SHARE);
      return { ...state, weights: { ...state.weights, [action.member]: weightToInput(next) } };
    }
    case 'item':
      return {
        ...state,
        items:
          action.index === undefined
            ? [...state.items, action.item]
            : state.items.map((item, index) => (index === action.index ? action.item : item)),
      };
    case 'removeItem':
      return { ...state, items: state.items.filter((_, index) => index !== action.index) };
    case 'shareRest': {
      // « Partager à N »: what the typed amounts leave to nobody becomes a separate amount without a name for every member checked.
      const rest = unassignedRest(state);
      if (rest === undefined) {
        return state;
      }
      // Common costs, except on an expense where someone has nothing: their part is then what they have of their own.
      const left = completionIn(state);
      const own = left !== undefined && left.missing.length > 0;
      const shared: ItemDraft = { ...(own ? {} : { common: true }), label: '', amount: centsToInput(rest), members: [...state.checked] };
      return { ...state, items: [...state.items, shared] };
    }
    case 'giveRest': {
      const taker = restTaker(state);
      return taker === undefined ? state : { ...state, amounts: { ...state.amounts, [taker.member]: centsToInput(taker.amount) } };
    }
  }
}

/** Hundredths of shares as a person types them, without useless decimals: 100 is « 1 », 150 « 1,5 », 125 « 1,25 ». */
export function weightToInput(hundredths: number): string {
  const decimals = hundredths % 100;
  const whole = String(Math.trunc(hundredths / 100));
  return decimals === 0 ? whole : `${whole},${String(decimals).padStart(2, '0').replace(/0$/, '')}`;
}

/** Number of shares of a member in a split by shares, as typed or « 1 ». */
export function weightOf(state: FormState, member: MemberId): string {
  return state.weights[member] ?? '1';
}

/** Number of shares of a member in hundredths, read as an amount is (two decimals at most, never rounded); none when it cannot be read. */
export function weightHundredthsOf(state: FormState, member: MemberId): number | undefined {
  return typedCents(weightOf(state, member));
}

/** Amount typed for a member, trimmed; empty when none, the member then sharing what is left. */
export function typedOf(state: FormState, member: MemberId): string {
  return (state.amounts[member] ?? '').trim();
}

/** Whether the split says more than equal shares: an expense to complete, whatever it misses, a separate amount, an amount typed in a split by amounts, or weights not all the same, or one unreadable, in a split by shares. */
export function isCustomized(state: FormState): boolean {
  // Said as equal shares, an expense nobody answered yet would be completed by the correction of its title.
  if (state.toComplete === true || state.items.length > 0) {
    return true;
  }
  if (state.mode === 'amounts') {
    return state.checked.some((member) => typedOf(state, member) !== '');
  }
  if (state.mode === 'weights') {
    const hundredths = state.checked.map((member) => weightHundredthsOf(state, member));
    // A share that cannot be saved is shown as an error, even typed the same for everyone: never silently saved as equal shares.
    const unreadable = hundredths.some((value) => value === undefined || value <= 0 || value > MAX_WEIGHT_HUNDREDTHS);
    return unreadable || new Set(hundredths).size > 1;
  }
  return false;
}

/** The mode the form saves in: a split by amounts or by shares that precises nothing is an equal split. */
export function savedMode(state: FormState): SplitMode {
  return isCustomized(state) ? state.mode : 'equal';
}

/** A new expense: paid by who I am, for me alone at first, an expense concerning 3 members in the median and never the whole group. */
export function newExpense({ id, me, today }: { id: OperationId; me: MemberId; today: string }): FormState {
  return {
    id,
    kind: 'expense',
    title: '',
    date: today,
    amount: '',
    payer: me,
    coPayers: [],
    mode: 'equal',
    checked: [me],
    amounts: {},
    weights: {},
    items: [],
  };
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
    coPayers: [],
    mode: 'amounts',
    checked: to === undefined ? [] : [to],
    amounts: {},
    weights: {},
    items: [],
  };
}

/** A line of an entry, whatever its version: a fixed amount, or a weight in hundredths (one share is 100). */
type NeutralLine = { readonly member: MemberId; readonly amount: number } | { readonly member: MemberId; readonly hundredths: number };

/** A co-payer as an entry holds them. */
interface NeutralCoPayer {
  readonly member: MemberId;
  readonly amount: number;
}

/** A separate amount as an entry holds it. */
interface NeutralItem {
  readonly id?: ItemId;
  readonly common?: true;
  readonly label?: string;
  readonly description?: string;
  readonly amount: number;
  readonly members: readonly MemberId[];
}

/**
 * The form of an operation to modify, opened so that saving it unchanged keeps every share to the cent. The first of these forms whose saved
 * shares are those of the operation:
 * - equal weights, or fixed amounts that an equal split of the total gives back exactly (most imported expenses): an equal split;
 * - unequal weights alone, with or without separate amounts: a split by shares, as they are;
 * - fixed amounts, alone or with equal weights, with or without separate amounts: the amounts typed, the other members sharing what is left;
 * - always: every member's share typed, which an entry written by the API alone may need (fixed amounts mixed with unequal weights, a member of a
 *   separate amount without a line while something is left, a share at 0); its separate amounts are then folded into those typed shares, and a
 *   share below zero becomes a discount for that member alone.
 */
export function editForm(operation: OperationView): FormState {
  const { entry, effect } = operation;
  const base = openedFields(operation);
  if (entry.kind === 'reimbursement') {
    return { ...base, mode: 'amounts', checked: effect.shares.map((share) => share.member) };
  }
  // The share of each member typed, fixed amounts making the total, and a share below zero a discount of its member's own: whole cents everywhere,
  // which no rounding moves, so the same shares whatever the entry.
  const owed = effect.shares.filter((share) => share.amount < 0);
  const typed: FormState = {
    ...base,
    amount: centsToInput(effect.total - owed.reduce((sum, share) => sum + share.amount, 0)),
    mode: 'amounts',
    checked: effect.shares.map((share) => share.member),
    amounts: Object.fromEntries(effect.shares.flatMap((share) => (share.amount > 0 ? [[share.member, centsToInput(share.amount)]] : []))),
    items: owed.map((share) => ({ label: '', amount: centsToInput(Math.abs(share.amount)), members: [share.member], discount: true })),
  };
  const shares = JSON.stringify(effect.shares);
  return candidateForms(entry, base).find((form) => JSON.stringify(previewEffect(form)?.shares) === shares) ?? typed;
}

/** What the form of a saved operation opens with whatever its split, left empty. */
function openedFields(operation: ShownOperation): Omit<FormState, 'mode' | 'checked'> {
  const { entry } = operation;
  return {
    id: operation.id,
    kind: entry.kind,
    title: operation.title,
    date: operation.date,
    ...(operation.emoji === undefined ? {} : { emoji: operation.emoji }),
    ...(operation.captures === undefined ? {} : { captures: operation.captures }),
    // As written, tags the group does not know included: a copy of those it knows would lose one created by another phone since the group was read.
    ...(operation.rawTags === undefined ? {} : { tags: operation.rawTags }),
    ...(operation.refundOf === undefined ? {} : { refundOf: operation.refundOf }),
    payer: entry.payer,
    coPayers: coPayersOf(entry).map((coPayer) => ({ member: coPayer.member, amount: centsToInput(coPayer.amount) })),
    // The amount entered, before the discounts: the effect's total is what was paid.
    // An income says what was received, its form the amount entered as any other.
    amount: centsToInput(entry.kind === 'income' && entry.version === 2 ? entry.total : enteredAmount(operation)),
    amounts: {},
    weights: {},
    items: [],
  };
}

const draftOf = (item: EntryItem): ItemDraft => ({
  ...(item.id === undefined ? {} : { id: item.id }),
  ...(item.common === undefined ? {} : { common: item.common }),
  label: item.label ?? '',
  ...(item.description === undefined ? {} : { description: item.description }),
  amount: centsToInput(Math.abs(item.amount)),
  members: [...item.members],
  ...(item.amount < 0 ? { discount: true } : {}),
});

/**
 * The form of an expense to complete, opened so that saving it unchanged says the same thing, nothing missing given to anyone. One completed by an
 * answer still waiting here opens so too: rewritten as an ordinary expense (equal shares, a separate amount without identifier), it would no longer
 * be compared with the answers of others, and the server would refuse it.
 */
export function editWaiting(expense: ShownOperation): FormState {
  const { entry } = expense;
  const items = itemsOf(entry);
  return {
    ...openedFields(expense),
    toComplete: true,
    basedOn: expense.answerStart,
    mode: 'amounts',
    checked:
      entry.version === 3
        ? [...entry.participants]
        : [...new Set([...entry.lines.map((line) => line.member), ...items.flatMap((item) => item.members)])],
    amounts: Object.fromEntries(entry.lines.filter((line) => 'amount' in line).map((line) => [line.member, centsToInput(line.amount)])),
    items: items.map(draftOf),
  };
}

/** The form of a saved expense, as one to complete as long as its changes are answers. */
export const editExpense = (expense: ShownOperation): FormState =>
  isToComplete(expense) || expense.answerStart !== undefined ? editWaiting(expense) : editForm(expense);

/**
 * An expense to complete once « Partager à N » gave everyone what is left, when that is all it misses: each participant has something, and no separate
 * amount is for nobody.
 */
export function sharedRest(expense: WaitingExpense): FormState | undefined {
  const { looseRest, missing, toAssign } = expense.completion;
  if (looseRest === 0 || missing.length > 0 || toAssign.length > 0) {
    return undefined;
  }
  const shared = formReducer(editWaiting(expense), { type: 'shareRest' });
  // None when the entry cannot hold one more separate amount.
  return readEntry(shared).ok ? shared : undefined;
}

/** The forms that may say an entry in the fewest words, most likely first; `editForm` keeps the first that saves the same shares. */
function candidateForms(entry: FullEntry, base: Omit<FormState, 'mode' | 'checked'>): FormState[] {
  // A weight `w` of the version 1 is `100 × w` hundredths of the version 2, which gives the same cents (docs/decisions/saisie-version-2.md).
  const lines: NeutralLine[] = entry.lines.map((line) =>
    'amount' in line
      ? { member: line.member, amount: line.amount }
      : { member: line.member, hundredths: 'weight' in line ? line.weight * ONE_SHARE : line.weightHundredths },
  );
  const items = itemsOf(entry);
  const fixed = lines.flatMap((line) => ('amount' in line ? [line] : []));
  const weighted = lines.flatMap((line) => ('hundredths' in line ? [line] : []));
  const lineMembers = lines.map((line) => line.member);
  // A member of a separate amount without a line gets an empty line, which shares what is left when there is something left.
  const itemOnly = [...new Set(items.flatMap((item) => item.members))].filter((member) => !lineMembers.includes(member));
  const checked = [...lineMembers, ...itemOnly];
  const withItems = {
    ...base,
    items: items.map(draftOf),
  };
  const equalWeights = new Set(weighted.map((line) => line.hundredths)).size <= 1;
  const amountsForm: FormState = {
    ...withItems,
    mode: 'amounts',
    checked,
    amounts: Object.fromEntries(fixed.map((line) => [line.member, centsToInput(line.amount)])),
  };
  const weightsForm: FormState = {
    ...withItems,
    mode: 'weights',
    checked,
    weights: Object.fromEntries(weighted.map((line) => [line.member, weightToInput(line.hundredths)])),
  };
  return [
    ...(items.length === 0 && (fixed.length === 0 ? equalWeights : weighted.length === 0) ? [{ ...base, mode: 'equal' as const, checked }] : []),
    ...(equalWeights ? [amountsForm] : []),
    ...(fixed.length === 0 && weighted.length > 0 ? [weightsForm] : []),
  ];
}

/** What a separate amount says as typed, its identifier and mark of common costs aside. */
const itemMeaning = (item: ItemDraft) => [
  item.label.trim(),
  (item.description ?? '').trim(),
  item.amount.trim(),
  item.members.toSorted(),
  item.discount ?? false,
];

/** Whether a separate amount was added or changed since the form `opened`. */
export function itemChanged(opened: FormState, item: ItemDraft): boolean {
  const before = opened.items.find((candidate) => candidate.id !== undefined && candidate.id === item.id);
  return before === undefined || JSON.stringify(itemMeaning(before)) !== JSON.stringify(itemMeaning(item));
}

/** Whether the form says something else than when it opened, what a person would lose by leaving it; only the values of the saved mode count. */
export function hasChanged(initial: FormState, state: FormState): boolean {
  const meaning = (form: FormState) => {
    // The split of an expense followed is worked out from it, not typed: following it or not is what a person chose,
    // and leaving the shares saved for those it gives now.
    const follows = form.income?.follows ?? false;
    const checked = follows ? [] : form.checked.toSorted();
    const mode = follows ? 'equal' : form.kind === 'reimbursement' ? form.mode : savedMode(form);
    const lines =
      mode === 'weights'
        ? checked.map((member) => weightHundredthsOf(form, member) ?? weightOf(form, member))
        : mode === 'amounts'
          ? checked.map((member) => typedOf(form, member))
          : [];
    const items = (follows ? [] : form.items).map(itemMeaning);
    const coPayers = form.coPayers.map((coPayer) => [coPayer.member, coPayer.amount.trim()]);
    // A capture taken out of a saved expense changes what its next version cites.
    const captures = form.captures?.map((capture) => capture.version) ?? [];
    const tags = Object.entries(form.tags ?? {}).toSorted(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify([
      form.title,
      form.date,
      form.amount,
      form.payer,
      coPayers,
      mode,
      checked,
      lines,
      items,
      form.emoji ?? null,
      tags,
      captures,
      form.refundOf ?? null,
      follows,
      follows && form.income?.kept !== undefined,
    ]);
  };
  return meaning(initial) !== meaning(state);
}

export type AmountError = 'required' | 'invalid' | 'zero';
/**
 * What is wrong with the split as a whole; `over` and `unassigned` are those of the split's step, typed and separate amounts above or under the
 * total, and so are `discounts_reach_total`, discounts that take the whole amount entered and leave nothing to pay, and `too_many_items`, more
 * separate amounts than an entry holds (an order read on a receipt).
 */
export type SplitError =
  'none_checked' | 'same_member' | 'too_large' | 'several_receivers' | 'over' | 'unassigned' | 'discounts_reach_total' | 'too_many_items';

/**
 * What keeps the line of one member of a customized split from being read: an empty amount without a total, an amount or a number of shares that
 * cannot be read, a share of 0, or more shares than an entry holds.
 */
export type LineError = 'missing' | 'invalid' | 'zero' | 'too_large';

/** What keeps a separate amount from being saved: nobody left to share it, or an amount that cannot be read. */
export type ItemError = 'empty' | 'invalid';

/** What keeps the amount of a co-payer from being read: empty, unreadable, or 0. */
export type CoPayerError = 'missing' | 'invalid' | 'zero';

/**
 * What is wrong with the form, field by field; `lines` gives the members whose line of the split's step is wrong, `items` the separate amounts by
 * rank, `coPayers` the co-payers whose amount is wrong. The payer is `nothing_left` when the co-payers pay the whole total or more.
 */
export interface FormErrors {
  readonly title?: 'required' | 'too_long';
  readonly date?: 'invalid';
  readonly payer?: 'required' | 'nothing_left';
  readonly coPayers?: Readonly<Partial<Record<MemberId, CoPayerError>>>;
  readonly amount?: AmountError;
  readonly split?: SplitError;
  readonly lines?: Readonly<Partial<Record<MemberId, LineError>>>;
  readonly items?: Readonly<Partial<Record<number, ItemError>>>;
}

/** Whether every error of the form is one of the split's step, which then shows them; the others are those of the expense itself. */
export function onlySplitErrors(errors: FormErrors): boolean {
  const keys = Object.keys(errors);
  return (
    keys.length > 0 &&
    keys.every(
      (key) =>
        key === 'lines' ||
        key === 'items' ||
        (key === 'split' &&
          (errors.split === 'over' ||
            errors.split === 'unassigned' ||
            errors.split === 'discounts_reach_total' ||
            errors.split === 'too_many_items')),
    )
  );
}

type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly errors: FormErrors };

/** Cents of a typed amount, none when it is empty or cannot be read. */
export function typedCents(typed: string): Cents | undefined {
  const parsed = enteredAmountSchema.safeParse(typed);
  return parsed.success ? parsed.data : undefined;
}

/** Who paid, the first paying the rest: none until a payer is chosen. */
export function payersOf(state: FormState): MemberId[] {
  return state.payer === undefined ? [] : [state.payer, ...state.coPayers.map((coPayer) => coPayer.member)];
}

/**
 * What the payers paid together: the total typed, or left empty the sum of the amounts once every line of a split by amounts and every separate
 * amount reads, as `readEntry` takes it, less the discounts; none while unknown.
 */
export function payersTotal(state: FormState): number | undefined {
  const total = amountEntered(state);
  return total === undefined ? undefined : total - paidDiscounts(state);
}

/** The amount entered, before the discounts: the total typed, or left empty the sum of the amounts once they all read; none while unknown. */
export function amountEntered(state: FormState): number | undefined {
  // On an expense to complete, the sum of what is given yet is no total.
  return state.amount.trim() === '' && state.toComplete !== true ? summedTotal(state) : typedTotal(state);
}

/**
 * The amount entered when the discounts reach it: nothing would be left to pay, which the entry refuses (`discounts_reach_total`); none while
 * they stay under it or it is unknown.
 */
export function reachedByDiscounts(state: FormState): number | undefined {
  const total = amountEntered(state);
  const discounts = paidDiscounts(state);
  return total !== undefined && discounts > 0 && discounts >= total ? total : undefined;
}

/** The total of a form left without one: the sum of the amounts once every line of a split by amounts and every separate amount reads. */
function summedTotal(state: FormState): number | undefined {
  const reads = (typed: string) => (typedCents(typed) ?? 0) > 0;
  const complete =
    savedMode(state) === 'amounts' &&
    state.checked.every((member) => reads(typedOf(state, member))) &&
    state.items.every((item) => reads(item.amount) && item.members.length > 0);
  const sum = typedSum(state);
  return complete && sum > 0 ? sum : undefined;
}

/** What the first payer pays: what the co-payers' amounts that read leave of the total; none while the total is unknown. At 0 or less, an error. */
export function payerRest(state: FormState): number | undefined {
  const total = payersTotal(state);
  return total === undefined ? undefined : total - state.coPayers.reduce((sum, coPayer) => sum + (typedCents(coPayer.amount.trim()) ?? 0), 0);
}

/**
 * Whether a separate amount counts in the sums: one for someone, or on an expense one to pay, part of the total though nobody took it yet. A discount
 * for nobody counts on an expense to complete only: until it is saved as one, what was paid does not count it.
 */
export const countsIn = (state: FormState, item: ItemDraft): boolean =>
  state.toComplete === true || item.members.length > 0 || (state.kind === 'expense' && item.discount !== true);

/** Sum of the separate amounts to pay that can be read and count (`countsIn`): what they take of the total. */
export function itemsSum(state: FormState): number {
  return state.items.reduce((sum, item) => sum + (item.discount !== true && countsIn(state, item) ? (typedCents(item.amount) ?? 0) : 0), 0);
}

/** Sum of the discounts that can be read and count (`countsIn`): what they take off what was paid, never off the total. */
export function discountsSum(state: FormState): number {
  return state.items.reduce((sum, item) => sum + (item.discount === true && countsIn(state, item) ? (typedCents(item.amount) ?? 0) : 0), 0);
}

/** What the discounts take off what the payers paid: on an expense those for nobody too, which count once it is saved to complete. */
export const paidDiscounts = (state: FormState): number => discountsSum(state.kind === 'expense' ? { ...state, toComplete: true } : state);

/** Sum of the amounts typed for the members checked and of the separate amounts, those that can be read: the total when it is left empty. */
export function typedSum(state: FormState): number {
  return state.checked.reduce((sum, member) => sum + (typedCents(typedOf(state, member)) ?? 0), itemsSum(state));
}

/** The total typed, when it reads as more than 0. */
export function typedTotal(state: FormState): Cents | undefined {
  const total = typedCents(state.amount);
  return total === undefined || total === 0 ? undefined : total;
}

/**
 * What a split by amounts leaves to nobody, every line typed, under the total: what « Partager à N » shares. None when there is a line to share it,
 * or nothing left. On an expense to complete, no line shares it: what nothing covers of the total, even when someone has nothing yet.
 */
export function unassignedRest(state: FormState): number | undefined {
  const total = typedTotal(state);
  if (
    state.mode !== 'amounts' ||
    total === undefined ||
    state.checked.length === 0 ||
    (state.toComplete !== true && state.checked.some((member) => typedOf(state, member) === ''))
  ) {
    return undefined;
  }
  const rest = total - typedSum(state);
  return rest > 0 ? rest : undefined;
}

/**
 * What an expense to complete still misses as the form stands, for what its steps say before it reads: what cannot be read is left out as not given
 * yet, and who is waited for is not said, the co-payers being left out. None on another form, without a total, or when the entry refuses it (amounts
 * above the total).
 */
export function completionIn(state: FormState): Omit<Completion, 'waitingFor'> | undefined {
  const total = typedTotal(state);
  if (state.toComplete !== true || total === undefined) {
    return undefined;
  }
  const lines = state.checked.flatMap((member) => {
    const amount = typedCents(typedOf(state, member)) ?? 0;
    return amount > 0 ? [{ member, amount }] : [];
  });
  const items = withItemIds(state).items.flatMap((item) => {
    const amount = typedCents(item.amount) ?? 0;
    return amount > 0 ? [itemOf(item, amount)] : [];
  });
  const entry = waitingEntry(state, state.payer ?? state.checked[0], total, lines, items, []);
  return entry === undefined ? undefined : completionOf(entry);
}

/**
 * On an expense to complete, the only member without anything when no separate amount to pay is left to give, and what is left: what
 * « Donner à Isidore » gives them.
 */
export function restTaker(state: FormState): { readonly member: MemberId; readonly amount: number } | undefined {
  const left = completionIn(state);
  const [member, ...others] = left?.missing ?? [];
  return left === undefined || member === undefined || others.length > 0 || left.looseRest === 0 || left.left > left.looseRest
    ? undefined
    : { member, amount: left.looseRest };
}

/** Whether a member has a part in a separate amount, which makes them concerned whatever their line. */
const inItems = (items: readonly NeutralItem[], member: MemberId) => items.some((item) => item.members.includes(member));

/** What the separate amounts to pay and the fixed amounts take of the total, which the weights share the rest of; a discount takes nothing of it. */
const takenOf = (lines: readonly NeutralLine[], items: readonly NeutralItem[]) =>
  items.reduce((sum, item) => sum + Math.max(0, item.amount), 0) + lines.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);

/**
 * The lines to write once the separate amounts and fixed amounts take the whole total: a weight has nothing left to share, which the entry refuses,
 * so that the line of a member of a separate amount is not written; those of other members stay, and the reader says their share is 0.
 */
function withoutIdleLines(lines: readonly NeutralLine[], items: readonly NeutralItem[], total: number | undefined): NeutralLine[] {
  return total === takenOf(lines, items) ? lines.filter((line) => 'amount' in line || !inItems(items, line.member)) : [...lines];
}

/**
 * The entry of these payers, lines and separate amounts: the version 1 whenever it can say them, which every phone reads; the version 2 for a
 * co-payer, a separate amount or a share with decimals, its total always written, the sum of the amounts when none was typed. None when the entry
 * refuses them.
 */
function writeEntry(
  state: FormState,
  payer: MemberId | undefined,
  total: number | undefined,
  lines: readonly NeutralLine[],
  items: readonly NeutralItem[],
  coPayers: readonly NeutralCoPayer[],
): FullEntry | undefined {
  if (coPayers.length === 0 && items.length === 0 && lines.every((line) => 'amount' in line || line.hundredths % ONE_SHARE === 0)) {
    const entry = entryV1Schema.safeParse({
      version: 1,
      kind: state.kind,
      payer,
      // Fixed amounts alone: the total is their sum, as an import writes it.
      ...(total === undefined || lines.every((line) => 'amount' in line) ? {} : { total }),
      lines: lines.map((line) => ('amount' in line ? line : { member: line.member, weight: line.hundredths / ONE_SHARE })),
    });
    return entry.success ? entry.data : undefined;
  }
  const entry = entryV2Schema.safeParse({
    version: 2,
    kind: state.kind,
    payer,
    ...(coPayers.length === 0 ? {} : { coPayers }),
    total: total ?? takenOf(lines, items),
    lines: lines.map((line) => ('amount' in line ? line : { member: line.member, weightHundredths: line.hundredths })),
    ...(items.length === 0 ? {} : { items }),
  });
  return entry.success ? entry.data : undefined;
}

/** An expense entered to be completed, in version 3; none when the entry refuses it. */
function waitingEntry(
  state: FormState,
  payer: MemberId | undefined,
  total: number,
  lines: readonly NeutralLine[],
  items: readonly NeutralItem[],
  coPayers: readonly NeutralCoPayer[],
): EntryV3 | undefined {
  return entryV3Schema.safeParse({
    version: 3,
    kind: state.kind,
    payer,
    ...(coPayers.length === 0 ? {} : { coPayers }),
    total,
    participants: state.checked,
    lines,
    ...(items.length === 0 ? {} : { items }),
  }).data;
}

/**
 * Whether a separate amount added to an ordinary expense is written with an identifier, and a new mark of common costs with it. Off: a phone whose app
 * dates from before both were read refuses the whole page of changes that holds one. On an expense to complete, whose version asks for them, they
 * always are.
 */
const IDENTIFIES_ORDINARY_ITEMS = false;

/**
 * The separate amounts of an expense as it is written, those added here given an identifier; the only place that draws one. While an ordinary expense
 * has none (`ordinary`), nor is the mark of common costs written without one.
 */
export function withItemIds(state: FormState, ordinary = IDENTIFIES_ORDINARY_ITEMS): FormState {
  const identified = state.kind === 'expense' && (ordinary || state.toComplete === true);
  return {
    ...state,
    items: state.items.map((item) => {
      if (item.id !== undefined) {
        return item;
      }
      const { common, ...unmarked } = item;
      return identified ? { ...item, id: itemIdSchema.parse(crypto.randomUUID()) } : common === undefined ? item : unmarked;
    }),
  };
}

/**
 * A separate amount as saved from the cents typed: its identifier and mark of common costs as opened, its label and description trimmed, each absent
 * when empty; below zero for a discount. Without anyone on an expense to complete, the entry refuses the mark: the form keeps it, for a gesture undone.
 */
function itemOf(item: ItemDraft, cents: number): NeutralItem {
  const label = item.label.trim();
  const description = (item.description ?? '').trim();
  return {
    ...(item.id === undefined ? {} : { id: item.id }),
    ...(item.common === undefined || item.discount === true || item.members.length === 0 ? {} : { common: item.common }),
    ...(label === '' ? {} : { label }),
    ...(description === '' ? {} : { description }),
    amount: item.discount === true ? -cents : cents,
    members: item.members,
  };
}

/** What a total leaves to share once the separate amounts of an expense nobody took yet are out of it: they are in no one's share. */
const givenOf = (state: FormState, total: number | undefined): number | undefined =>
  total === undefined ? undefined : total - itemsSum({ ...state, items: state.items.filter((item) => item.members.length === 0) });

/**
 * The effect of the split as it stands, for what the split's step shows beside each line before the form reads: the typed amounts that read
 * fixed, the other members sharing what they leave of the total, or the shares of each weight, with the separate amounts. Written as the saved
 * entry is, so that every cent shown is the one saved. None without a total to share, or when the amounts leave nothing to share out. On an expense to
 * complete, the part of each member in what is given yet, a cent of which may still move until nothing is missing.
 */
export function provisionalEffect(state: FormState): Effect | undefined {
  const payer = state.payer ?? state.checked[0];
  // A line being typed (« 12, ») or at 0 is left out until it reads, the others keeping their shares; so is a separate amount without anyone.
  const given = state.items.flatMap((item) => {
    const amount = typedCents(item.amount) ?? 0;
    return amount > 0 && item.members.length > 0 ? [itemOf(item, amount)] : [];
  });
  const lines =
    state.mode === 'weights'
      ? state.checked.flatMap((member): NeutralLine[] => {
          const hundredths = weightHundredthsOf(state, member) ?? 0;
          return hundredths > 0 && hundredths <= MAX_WEIGHT_HUNDREDTHS ? [{ member, hundredths }] : [];
        })
      : state.checked.flatMap((member): NeutralLine[] => {
          const typed = typedOf(state, member);
          if (typed === '') {
            return state.toComplete === true ? [] : [{ member, hundredths: ONE_SHARE }];
          }
          const amount = typedCents(typed) ?? 0;
          return amount > 0 ? [{ member, amount }] : [];
        });
  // Every line typed without a total: they make it. On an expense to complete, what is given yet, the rest being nobody's.
  const total =
    state.toComplete === true
      ? takenOf(lines, given)
      : givenOf(
          state,
          typedTotal(state) ??
            (state.mode === 'amounts' && lines.every((line) => 'amount' in line) && state.amount.trim() === '' ? typedSum(state) : undefined),
        );
  if (total === undefined || total <= 0 || payer === undefined) {
    return undefined;
  }
  // On an expense to complete, discounts that reach what is given yet would hide every part.
  const off = given.reduce((sum, item) => sum + Math.max(0, -item.amount), 0);
  const items = state.toComplete === true && off >= total ? given.filter((item) => item.amount > 0) : given;
  // Without the co-payers, which change who paid and no share: the shares show while their amounts are typed.
  const entry = writeEntry(state, payer, total, withoutIdleLines(lines, items, total), items, []);
  return entry === undefined ? undefined : computeEffect(state.id, entry);
}

/** Share of each member in an effect, 0 for those it leaves out. */
export function shareOf(effect: Effect | undefined, member: MemberId): number | undefined {
  return effect === undefined ? undefined : (effect.shares.find((share) => share.member === member)?.amount ?? 0);
}

/** An entry written, or what the fields allow and the schema refuses: a sum of amounts above the largest total. */
function written(entry: Entry | undefined): Read<Entry> {
  return entry === undefined ? { ok: false, errors: { split: 'too_large' } } : { ok: true, value: entry };
}

/**
 * The entry the form describes, or what keeps it from being one: of an expense to complete, its version 3 while something is missing, which is no error,
 * then the version 2 that says the same. `ordinaryIds` as `withItemIds` has it.
 */
export function readEntry(form: FormState, ordinaryIds?: boolean): Read<Entry> {
  const state = withItemIds(form, ordinaryIds);
  const toComplete = state.toComplete === true;
  const errors: {
    payer?: 'required' | 'nothing_left';
    coPayers?: Partial<Record<MemberId, CoPayerError>>;
    amount?: AmountError;
    split?: SplitError;
    lines?: Partial<Record<MemberId, LineError>>;
    items?: Partial<Record<number, ItemError>>;
  } = {};
  if (state.payer === undefined) {
    errors.payer = 'required';
  }
  const typedTotalText = state.amount.trim();
  const total = typedCents(typedTotalText);
  const mode = state.kind === 'reimbursement' ? 'reimbursement' : savedMode(state);
  // Only a split whose every amount is typed may leave the total empty: it is their sum (docs/decisions/saisie-par-montants.md).
  if (mode !== 'amounts' || typedTotalText !== '' || toComplete) {
    if (typedTotalText === '') {
      errors.amount = 'required';
    } else if (total === undefined) {
      errors.amount = 'invalid';
    } else if (total === 0) {
      errors.amount = 'zero';
    }
  }
  if (mode === 'reimbursement') {
    const [receiver, ...others] = state.checked;
    if (others.length > 0) {
      // A reimbursement to several members, from another client: one total cannot say what each received.
      errors.split = 'several_receivers';
    } else if (receiver === undefined) {
      errors.split = 'none_checked';
    } else if (receiver === state.payer) {
      errors.split = 'same_member';
    }
    if (Object.keys(errors).length > 0 || receiver === undefined || total === undefined) {
      return { ok: false, errors };
    }
    return written(writeEntry(state, state.payer, undefined, [{ member: receiver, amount: total }], [], []));
  }
  if (state.checked.length === 0) {
    errors.split = 'none_checked';
  }
  const lineErrors: Partial<Record<MemberId, LineError>> = {};
  const items: NeutralItem[] = [];
  const itemErrors: Partial<Record<number, ItemError>> = {};
  for (const [index, item] of state.items.entries()) {
    const amount = typedCents(item.amount);
    if (amount === undefined || amount === 0) {
      itemErrors[index] = 'invalid';
    } else if (item.members.length === 0 && !toComplete) {
      itemErrors[index] = 'empty';
    } else {
      items.push(itemOf(item, amount));
    }
  }
  // The lines that read; a member without a typed amount shares what is left, one share each, or misses theirs on an expense to complete.
  const lines: NeutralLine[] = [];
  for (const member of state.checked) {
    if (mode === 'equal') {
      lines.push({ member, hundredths: ONE_SHARE });
    } else if (mode === 'weights') {
      const hundredths = weightHundredthsOf(state, member);
      if (hundredths === undefined) {
        lineErrors[member] = 'invalid';
      } else if (hundredths === 0) {
        lineErrors[member] = 'zero';
      } else if (hundredths > MAX_WEIGHT_HUNDREDTHS) {
        lineErrors[member] = 'too_large';
      } else {
        lines.push({ member, hundredths });
      }
    } else {
      const typed = typedOf(state, member);
      const amount = typedCents(typed);
      if (typed === '') {
        if (!toComplete) {
          lines.push({ member, hundredths: ONE_SHARE });
        }
      } else if (amount === undefined) {
        lineErrors[member] = 'invalid';
      } else if (amount === 0) {
        lineErrors[member] = 'zero';
      } else {
        lines.push({ member, amount });
      }
    }
  }
  const open = lines.flatMap((line) => ('hundredths' in line ? [line.member] : []));
  const taken = takenOf(lines, items);
  const allRead = Object.keys(lineErrors).length === 0 && Object.keys(itemErrors).length === 0;
  // A total typed but in error says nothing yet of what the lines leave to share.
  const sharedTotal = errors.amount === undefined && total !== undefined ? total : undefined;
  if (typedTotalText === '') {
    // Without a total, every line of a split by amounts must be typed; any other split is told to give a total.
    for (const member of mode === 'amounts' ? open : []) {
      lineErrors[member] = 'missing';
    }
  } else if (toComplete) {
    if (sharedTotal !== undefined && taken > sharedTotal) {
      errors.split = 'over';
    }
  } else if (sharedTotal !== undefined && mode !== 'equal') {
    if (open.length === 0 && mode === 'amounts') {
      if (allRead && taken !== sharedTotal) {
        errors.split = taken > sharedTotal ? 'over' : 'unassigned';
      }
    } else if (taken > sharedTotal) {
      errors.split = 'over';
    } else if (taken === sharedTotal) {
      // Nothing left for the weights: the line of a member of a separate amount is not written, any other member is left with a share of 0.
      for (const member of open.filter((candidate) => !inItems(items, candidate))) {
        lineErrors[member] = 'zero';
      }
    }
  }
  // The co-payers, each at the amount typed; the first payer pays the rest of the total, the sum of the lines when it is left empty.
  const coPayers: CoPayer[] = [];
  const coPayerErrors: Partial<Record<MemberId, CoPayerError>> = {};
  for (const { member, amount: typed } of state.coPayers) {
    const amount = typedCents(typed.trim());
    if (typed.trim() === '') {
      coPayerErrors[member] = 'missing';
    } else if (amount === undefined) {
      coPayerErrors[member] = 'invalid';
    } else if (amount === 0) {
      coPayerErrors[member] = 'zero';
    } else {
      coPayers.push({ member, amount });
    }
  }
  const enteredTotal = sharedTotal ?? (typedTotalText === '' && mode === 'amounts' && open.length === 0 && allRead && taken > 0 ? taken : undefined);
  // The co-payers share what was paid, the total less the discounts.
  const discounts = items.reduce((sum, item) => sum - Math.min(0, item.amount), 0);
  // Discounts that take the whole amount leave nothing to pay, which the co-payers' own error would only repeat.
  const discountsReach = enteredTotal !== undefined && discounts > 0 && discounts >= enteredTotal;
  if (discountsReach) {
    errors.split = 'discounts_reach_total';
  } else if (
    Object.keys(coPayerErrors).length === 0 &&
    enteredTotal !== undefined &&
    coPayers.length > 0 &&
    coPayers.reduce((sum, coPayer) => sum + coPayer.amount, 0) >= enteredTotal - discounts
  ) {
    errors.payer = 'nothing_left';
  }
  if (Object.keys(coPayerErrors).length > 0) {
    errors.coPayers = coPayerErrors;
  }
  if (Object.keys(lineErrors).length > 0) {
    errors.lines = lineErrors;
  }
  if (Object.keys(itemErrors).length > 0) {
    errors.items = itemErrors;
  }
  // The entry would refuse them, which `too_large` would tell as a total too large: said as what it is (an order read on a receipt).
  if (state.items.length > MAX_ENTRY_ITEMS) {
    errors.split = 'too_many_items';
  }
  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  // Fixed amounts first, as the entries written before separate amounts: the order of the lines changes no share.
  const ordered = [...lines.filter((line) => 'amount' in line), ...lines.filter((line) => 'hundredths' in line)];
  const waiting = toComplete && sharedTotal !== undefined ? waitingEntry(state, state.payer, sharedTotal, lines, items, coPayers) : undefined;
  const entry = toComplete
    ? waiting && (completedEntry(waiting) ?? waiting)
    : state.shares !== undefined && state.payer !== undefined
      ? incomeEntry(state.payer, coPayers, state.shares)
      : writeEntry(state, state.payer, sharedTotal, withoutIdleLines(ordered, items, sharedTotal), items, coPayers);
  if (entry === undefined) {
    return written(entry);
  }
  // A member checked whose whole share (line and separate amounts) comes out at 0 would be silently left out of a customized split; an equal split
  // says it beside « Pour qui » (`eachShare`). A discount that brings a share to 0 says why, and is no error.
  const effect = computeEffect(state.id, entry);
  const discounted = (member: MemberId) => items.some((item) => item.amount < 0 && item.members.includes(member));
  const free = toComplete ? state.checked.filter((member) => !lines.some((line) => line.member === member)) : open;
  const zero = mode === 'equal' ? [] : free.filter((member) => shareOf(effect, member) === 0 && !discounted(member));
  if (zero.length > 0) {
    return { ok: false, errors: { lines: Object.fromEntries(zero.map((member) => [member, 'zero' as const])) } };
  }
  return { ok: true, value: entry };
}

/**
 * What an equal split says next to “For whom”: each share, `low` and `high` differing by the leftover cent. None for a customized split, for the
 * uneven shares of an expense an income follows, or while the shares or the total cannot be read.
 */
export function eachShare(state: FormState): { readonly low: number; readonly high: number } | undefined {
  const shares = savedMode(state) === 'equal' ? previewShares(state) : undefined;
  if (shares === undefined) {
    return undefined;
  }
  const amounts = shares.map((share) => share.amount);
  // A total under one cent each leaves some members a share of 0, which the effect leaves out.
  const low = shares.length < state.checked.length ? 0 : Math.min(...amounts);
  const high = Math.max(...amounts);
  return high - low > 1 ? undefined : { low, high };
}

/** Shares of the form as it stands, whatever its payers: co-payers change who paid and no share, and their amounts in error hide none. */
export function previewShares(state: FormState): Effect['shares'] | undefined {
  return previewEffect({ ...state, coPayers: [] })?.shares;
}

/** Effect of the form as it stands, to preview each share before saving; none while the form is not an entry, or misses something. */
export function previewEffect(state: FormState): Effect | undefined {
  const entry = readEntry(state);
  return entry.ok ? computeEffect(state.id, entry.value) : undefined;
}

/** The revision to send: a new `revisionId` for each send, the author being who I am. */
export function readForm(state: FormState, { revisionId, author }: { revisionId: RevisionId; author: MemberId }): Read<Operation> {
  const entry = readEntry(state);
  const title = operationTitleSchema.safeParse(state.title.trim());
  const tags = revisionTagsOf(state.tags);
  const operation = operationSchema.safeParse({
    id: state.id,
    revisionId,
    title: title.data,
    date: state.date,
    author,
    ...(state.emoji === undefined ? {} : { emoji: state.emoji }),
    ...(state.captures === undefined ? {} : { captures: state.captures }),
    ...(tags === undefined || state.kind !== 'expense' ? {} : { tags }),
    ...(state.refundOf === undefined ? {} : { refundOf: state.refundOf }),
    ...(state.basedOn === undefined ? {} : { basedOn: state.basedOn }),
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
