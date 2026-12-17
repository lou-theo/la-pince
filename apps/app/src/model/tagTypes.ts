import { DEFAULT_TAG_TYPE, MAX_TAG_TYPES, memberNameKey, type TagType, type TagTypeId } from '@la-pince/core';

import type { ShownOperation } from './group.ts';
import { tagPalettes, type Theme } from './tagColors.ts';

/** The angle between two hues of new types, in degrees: the hues it gives one after the other stay far apart, however many there are. */
export const GOLDEN_ANGLE = 137.508;

/** How far, in degrees, the hue a new type starts with keeps from every type when it can. */
const START_DISTANCE = 30;
/** Steps looked at: as many as the group may have types, and a few more. */
const START_STEPS = MAX_TAG_TYPES + 2;

const distance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/**
 * The hue a new type starts with, before the slider moves it: from the hue of « Catégorie », one golden angle further for each type the group has,
 * then for each step more while the hue is closer than `START_DISTANCE` to a type, a hue moved by hand being able to stand anywhere; past twelve
 * steps, the one farthest from every type. Only a start: any hue stays allowed, a close one included (decision `docs/decisions/etiquettes.md`).
 */
export function startHue(types: readonly TagType[]): number {
  const candidates = Array.from(
    { length: START_STEPS },
    (_step, index) => Math.round(DEFAULT_TAG_TYPE.hue + (types.length + index) * GOLDEN_ANGLE) % 360,
  );
  const room = (hue: number) => Math.min(360, ...types.map((type) => distance(hue, type.hue)));
  const far = candidates.find((hue) => room(hue) >= START_DISTANCE);
  return far ?? candidates.reduce((best, hue) => (room(hue) > room(best) ? hue : best));
}

/** The living type other than `self` that already has the name, compared as the server does (`memberNameKey`), or `undefined`. */
export function typeNameTakenBy(types: readonly TagType[], name: string, self?: TagTypeId): TagType | undefined {
  const key = memberNameKey(name);
  return key === '' ? undefined : types.find((type) => type.id !== self && memberNameKey(type.name) === key);
}

/** How many expenses carry a tag of `type`, counted as `tagUses` counts them: those to complete and those waiting to be sent included, a reimbursement never. */
export const expensesOfType = (operations: readonly ShownOperation[], type: TagTypeId): number =>
  operations.filter((operation) => operation.kind === 'expense' && operation.tags[type] !== undefined).length;

/** Step between two colors of the slider's background, in degrees. */
const GRADIENT_STEP = 15;

const gradients = new Map<Theme, string>();

/**
 * The background of the hue slider in `theme`: the strong color of a hue every 15°, each placed where the thumb's middle stands at that hue, the
 * thumb (2rem wide) never reaching the ends of the bar.
 */
export function hueGradient(theme: Theme): string {
  const kept = gradients.get(theme);
  if (kept !== undefined) {
    return kept;
  }
  const stops = Array.from({ length: 360 / GRADIENT_STEP + 1 }, (_stop, index) => {
    const hue = index * GRADIENT_STEP;
    return `${tagPalettes(hue % 360)[theme].strong} calc(1rem + (100% - 2rem) * ${String(Math.round((hue / 359) * 1000) / 1000)})`;
  });
  const gradient = `linear-gradient(90deg, ${stops.join(', ')})`;
  gradients.set(theme, gradient);
  return gradient;
}

/** A type shown above the slider: its hue and the length of its name, which gives the width of its mark. */
export interface HueMark {
  readonly hue: number;
  readonly name: string;
}

// shortcut: the widths are estimated, not measured: the bar of a phone 360 px wide, the marks from the length of their names; a wider screen only
// adds room, a mark wider than estimated may touch its neighbour, to measure if names that long show up. `CHAR`, `PADDING` and `MARK_MAX` follow
// `.mark` of `GroupTagType.module.css` (0.75rem, twice 0.5rem, 7.5rem).
const BAR = 264;
const CHAR = 7;
const PADDING = 16;
const GAP = 4;
/** Widest a mark may be, in pixels: a longer name ends with an ellipsis. */
const MARK_MAX = 120;

/**
 * The row of each mark, 0 just above the bar, in the order of `marks`: a mark goes to the first row where it overlaps no other. A mark is placed
 * along the bar at its hue, from its left edge at hue 0 to its right edge at hue 359, so that none leaves the bar.
 */
export function markRows(marks: readonly HueMark[]): number[] {
  const ends: number[] = [];
  const rows = marks.map(() => 0);
  for (const [index, mark] of [...marks.entries()].toSorted(([, a], [, b]) => a.hue - b.hue)) {
    const width = Math.min(MARK_MAX, Array.from(mark.name).length * CHAR + PADDING);
    const start = (mark.hue / 359) * (BAR - width);
    const free = ends.findIndex((end) => end + GAP <= start);
    const row = free === -1 ? ends.length : free;
    ends[row] = start + width;
    rows[index] = row;
  }
  return rows;
}
