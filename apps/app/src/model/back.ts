import { type Cents, centsSchema, type MemberId, memberIdSchema } from '@la-pince/core';

// The screens a member's sheet opens from: the balances, the transfers, and the two tabs of my page.
const SHEET_BACKS: readonly string[] = ['/soldes', '/soldes/remboursements', '/moi', '/moi/groupe'];
const DEFAULT_BACK = '/soldes';
const EXPENSES = '/';
// The screens of the menu besides, where a new expense opens from.
const MENU_BACKS: readonly string[] = [EXPENSES, '/statistiques'];

/** Link to a member's sheet, whose arrow leads back to `back`; an identifier needs no escaping (`memberIdSchema`). */
export function sheetHref(id: MemberId, back: string): string {
  return `/membres/${id}?${new URLSearchParams({ retour: back }).toString()}`;
}

/** My page with the sheet to pay `creditor` open, where a touched refund request of theirs leads. */
export function payHref(creditor: MemberId): string {
  return `/moi?${new URLSearchParams({ rembourser: creditor }).toString()}`;
}

/** The creditor to pay of my page's `?rembourser=`, none for anything else than a member's id. */
export function payingOf(rembourser: string | null): MemberId | undefined {
  return memberIdSchema.safeParse(rembourser).data;
}

/** Link to the page of a new reimbursement, given by `from` or received by `to`, of `amount` when it is known, closing back to `back`. */
export function reimbursementHref({ from, to, amount, back }: { from?: MemberId; to?: MemberId; amount?: Cents; back: string }): string {
  const search = new URLSearchParams();
  if (from !== undefined) {
    search.set('de', from);
  }
  if (to !== undefined) {
    search.set('a', to);
  }
  if (amount !== undefined) {
    search.set('montant', String(amount));
  }
  search.set('retour', back);
  return `/nouveau-remboursement?${search.toString()}`;
}

/** The amount of a reimbursement's link, in whole cents, read from its `?montant=`: none for anything else than an amount above zero. */
export function linkedAmount(montant: string | null): Cents | undefined {
  // Digits only: `Number` would also read « 1e3 », « 0x10 » or an empty text.
  const cents = centsSchema.safeParse(montant !== null && /^\d+$/.test(montant) ? Number(montant) : undefined);
  return cents.success && cents.data > 0 ? cents.data : undefined;
}

/**
 * Where the way back of a screen leads, read from its `?retour=`: for a member's sheet, one of the screens it opens from; for the reimbursement page,
 * also a sheet, itself with its way back, or the other screens of the menu, where a new expense opens from. Anything else (another site, a path outside the group's
 * screens) leads to the balances, and a sheet's link is rebuilt rather than taken as given.
 */
export function backOf(screen: 'sheet' | 'reimbursement', retour: string | null): string {
  if (retour === null) {
    return DEFAULT_BACK;
  }
  if (SHEET_BACKS.includes(retour)) {
    return retour;
  }
  if (screen === 'reimbursement' && MENU_BACKS.includes(retour)) {
    return retour;
  }
  const sheet = screen === 'reimbursement' ? /^\/membres\/([^/?#]+)(?:\?([^#]*))?$/.exec(retour) : null;
  const id = memberIdSchema.safeParse(sheet?.[1]);
  if (sheet === null || !id.success) {
    return DEFAULT_BACK;
  }
  return sheetHref(id.data, backOf('sheet', new URLSearchParams(sheet[2] ?? '').get('retour')));
}

/**
 * Where a new expense or income closes back to, read from its place in the history: the screen its first form opened from, written there by the menu or
 * by a change of type (`retour`) and read as the way back of a reimbursement's page (`backOf`); the expenses, where a new one opens from, when none was written.
 */
export function carriedBack(state: unknown): string {
  const retour = typeof state === 'object' && state !== null && 'retour' in state ? state.retour : undefined;
  return typeof retour === 'string' ? backOf('reimbursement', retour) : EXPENSES;
}
