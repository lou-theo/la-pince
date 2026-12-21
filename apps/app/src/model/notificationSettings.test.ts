import { DEFAULT_NOTIFICATION_PREFERENCES } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { chosenPreferences, expenseBoxes, type ExpenseNotices, withAdded, withChanged } from './notificationSettings.ts';

describe('chosenPreferences', () => {
  it('gives every preference never chosen its default, an entry from before the settings included', () => {
    expect(chosenPreferences(undefined)).toStrictEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(chosenPreferences({ others: 'added', reminders: false })).toStrictEqual({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      others: 'added',
      reminders: false,
    });
  });
});

describe('the two boxes of a line of expenses', () => {
  it('tick « Ajouts » for additions, and « Modifications » too for changes', () => {
    expect(expenseBoxes('none')).toStrictEqual({ added: false, changed: false });
    expect(expenseBoxes('added')).toStrictEqual({ added: true, changed: false });
    expect(expenseBoxes('added_and_changed')).toStrictEqual({ added: true, changed: true });
  });

  it('untick the changes with the additions, and tick the additions back alone', () => {
    expect(withAdded(false)).toBe('none');
    expect(withAdded(true)).toBe('added');
    expect(expenseBoxes(withAdded(true)).changed).toBe(false);
  });

  it('tick or untick the changes with the additions only', () => {
    const changed = (notices: ExpenseNotices, ticked: boolean) => withChanged(notices, ticked);
    expect([changed('added', true), changed('added_and_changed', false), changed('added_and_changed', true)]).toStrictEqual([
      'added_and_changed',
      'added',
      'added_and_changed',
    ]);
    expect([changed('none', true), changed('none', false)]).toStrictEqual(['none', 'none']);
  });
});
