import type { MemberId } from '@la-pince/core';

import type { BalanceAxis } from './balanceDays.ts';
import { addDays, daysBetween } from './dates.ts';

/** How many members the curves of the balances show beside the person shown, each in a color of its own. */
export const ADDED_CURVES = 4;

/**
 * The members added to the curves of the balances, at the place of their color: a member keeps their color while shown, and the color of one taken
 * away goes to the next added, the others keeping theirs.
 */
export type CurveSlots = readonly (MemberId | undefined)[];

export const NO_CURVES: CurveSlots = [];

/** The members added, in the order of their colors. */
export const addedMembers = (slots: CurveSlots): MemberId[] => slots.filter((member) => member !== undefined);

/** Takes `member` away from the curves added, freeing their color; the same slots when they were not there. */
export function withoutCurve(slots: CurveSlots, member: MemberId): CurveSlots {
  return slots.includes(member) ? slots.map((added) => (added === member ? undefined : added)) : slots;
}

/** Adds `member` in the first color free, or takes them away when they are there; the same slots when the four colors are taken. */
export function toggleCurve(slots: CurveSlots, member: MemberId): CurveSlots {
  if (slots.includes(member)) {
    return withoutCurve(slots, member);
  }
  const free = slots.indexOf(undefined);
  if (free !== -1) {
    return slots.map((added, index) => (index === free ? member : added));
  }
  return slots.length < ADDED_CURVES ? [...slots, member] : slots;
}

/** The day of `axis` at `fraction` of its width, from 0 on its first day to 1 on its last, the nearest whole day, within the axis. */
export function dayAt({ from, to }: BalanceAxis, fraction: number): string {
  return addDays(from, Math.round(Math.min(1, Math.max(0, fraction)) * daysBetween(from, to)));
}
