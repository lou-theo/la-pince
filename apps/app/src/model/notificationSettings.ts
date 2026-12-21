import { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences } from '@la-pince/core';

/** Every preference of a phone for a group, each chosen or at its default: what the screen shows and what the phone sends. */
export type ChosenPreferences = typeof DEFAULT_NOTIFICATION_PREFERENCES;

/** What the phone wants to be told of the expenses, those that concern me or the others: none, their additions, or their changes too. */
export type ExpenseNotices = ChosenPreferences['concerning'];

/** The preferences kept on the phone, those it never chose at their default: an entry saved before the settings has none. */
export function chosenPreferences(kept: NotificationPreferences | undefined): ChosenPreferences {
  const defaults = DEFAULT_NOTIFICATION_PREFERENCES;
  return {
    concerning: kept?.concerning ?? defaults.concerning,
    others: kept?.others ?? defaults.others,
    toComplete: kept?.toComplete ?? defaults.toComplete,
    completed: kept?.completed ?? defaults.completed,
    reminders: kept?.reminders ?? defaults.reminders,
    belowThreshold: kept?.belowThreshold ?? defaults.belowThreshold,
    weeklyBelowThreshold: kept?.weeklyBelowThreshold ?? defaults.weeklyBelowThreshold,
    refundRequests: kept?.refundRequests ?? defaults.refundRequests,
  };
}

/** The two boxes of a line of expenses, « Ajouts » and « Modifications », for one of the three choices. */
export function expenseBoxes(notices: ExpenseNotices): { readonly added: boolean; readonly changed: boolean } {
  return { added: notices !== 'none', changed: notices === 'added_and_changed' };
}

/** « Ajouts » ticked or not: unticked, the changes go with it, and ticked again it comes alone, « Modifications » to tick again. */
export const withAdded = (added: boolean): ExpenseNotices => (added ? 'added' : 'none');

/** « Modifications » ticked or not, which only the additions allow: without them, nothing changes. */
export function withChanged(notices: ExpenseNotices, changed: boolean): ExpenseNotices {
  if (notices === 'none') {
    return notices;
  }
  return changed ? 'added_and_changed' : 'added';
}
