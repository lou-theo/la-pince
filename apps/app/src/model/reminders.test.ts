import { describe, expect, it } from 'vitest';

import { remindedText } from './reminders.ts';

const state = (reachable: number, remindedToday: number, withoutNotifications: number) => ({ reachable, remindedToday, withoutNotifications });
const isidore = { names: 'Isidore', count: 1 };
const two = { names: 'Firmin et Isidore', count: 2 };

describe('remindedText', () => {
  it('says nothing when everyone can be reminded', () => {
    expect(remindedText(state(4, 0, 0), false, undefined)).toBeUndefined();
    expect(remindedText(state(0, 0, 0), false, undefined)).toBeUndefined();
  });

  it('counts those without notifications before anyone is reminded', () => {
    expect(remindedText(state(4, 0, 2), false, undefined)).toBe("2 n'ont pas activé les notifications");
    expect(remindedText(state(1, 0, 1), false, two)).toBe("1 n'a pas activé les notifications");
  });

  it('counts those reminded today, by my touch or already', () => {
    expect(remindedText(state(4, 4, 2), true, undefined)).toBe("4 relancées aujourd'hui, 2 sans notifications");
    expect(remindedText(state(4, 4, 2), false, undefined)).toBe("4 déjà relancées aujourd'hui, 2 sans notifications");
    expect(remindedText(state(4, 1, 0), true, undefined)).toBe("1 relancée aujourd'hui");
    expect(remindedText(state(4, 1, 0), false, undefined)).toBe("1 déjà relancée aujourd'hui");
  });

  it('gives no gender to those the screen names', () => {
    expect(remindedText(state(1, 1, 0), true, isidore)).toBe("Rappel envoyé aujourd'hui");
    expect(remindedText(state(2, 2, 0), false, two)).toBe("Rappel déjà envoyé aujourd'hui");
    expect(remindedText(state(1, 1, 1), true, two)).toBe("1 rappel envoyé aujourd'hui, 1 sans notifications");
    expect(remindedText(state(2, 1, 0), false, two)).toBe("1 rappel déjà envoyé aujourd'hui");
  });

  it('names those nobody can remind, and counts them when the numbers are not about those named', () => {
    const none = (without: number, named?: typeof two) => remindedText(state(0, 0, without), false, named);
    expect(none(1, isidore)).toBe("Isidore n'a pas activé les notifications : à prévenir autrement.");
    expect(none(2, two)).toBe("Firmin et Isidore n'ont pas activé les notifications : à prévenir autrement.");
    expect(none(5)).toBe("5 n'ont pas activé les notifications : à prévenir autrement.");
    expect(none(1, two)).toBe("1 n'a pas activé les notifications : à prévenir autrement.");
  });

  it('counts those who turned the reminders off with those without notifications, said as not receiving them', () => {
    const off = (reachable: number, reminded: number, without: number, remindersOff: number, named?: typeof two) =>
      remindedText({ ...state(reachable, reminded, without), remindersOff }, true, named);
    expect(off(0, 0, 0, 1, isidore)).toBe('Isidore ne reçoit pas les rappels : à prévenir autrement.');
    expect(off(0, 0, 1, 1, two)).toBe('Firmin et Isidore ne reçoivent pas les rappels : à prévenir autrement.');
    expect(off(2, 0, 0, 1)).toBe('1 ne reçoit pas les rappels');
    expect(off(2, 0, 1, 2)).toBe('3 ne reçoivent pas les rappels');
    expect(off(1, 1, 0, 1, two)).toBe("1 rappel envoyé aujourd'hui, 1 sans rappels");
    expect(off(1, 1, 0, 0, isidore)).toBe("Rappel envoyé aujourd'hui");
  });
});
