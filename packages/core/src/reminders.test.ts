import { describe, expect, it } from 'vitest';

import { type Operation, operationSchema } from './operation.ts';
import { automaticReminders, remindedResponseSchema, reminderRequestSchema, remindersResponseSchema } from './reminders.ts';

// “Pizzas”, 40.00 € paid by Basile for four, written by `author`: the dishes given leave the others to complete it.
let revisions = 0;
const version = (entry: object, author = 'basile'): Operation => {
  revisions += 1;
  return operationSchema.parse({ id: 'pizzas', revisionId: `r${String(revisions)}`, title: 'Pizzas', date: '2026-12-14', author, entry });
};
const dish = (id: string, amount: number, ...members: string[]) => ({ id, label: id, amount, members });
const pizzas = (items: object[], participants = ['agathe', 'basile', 'firmin', 'isidore']) => ({
  version: 3,
  kind: 'expense',
  payer: 'basile',
  total: 4000,
  participants,
  lines: [],
  items,
});
const deletion = (): Operation => {
  revisions += 1;
  return operationSchema.parse({
    id: 'pizzas',
    revisionId: `r${String(revisions)}`,
    title: 'Pizzas',
    date: '2026-12-14',
    author: 'basile',
    deleted: true,
  });
};

const agathe = dish('reine', 1000, 'agathe');
const basile = dish('calzone', 1000, 'basile');
const firmin = dish('napoli', 1000, 'firmin');
const isidore = dish('burrata', 1000, 'isidore');
const free = (item: { id: string; amount: number }) => dish(item.id, item.amount);

/** Who is reminded on each day from the first one to the twentieth, as `day: members`. */
const calendar = (versions: readonly (readonly [day: number, operation: Operation])[]) =>
  Array.from({ length: 20 }, (_, day) => day).flatMap((day) => {
    const reminders = automaticReminders(
      versions.filter(([received]) => received <= day).map(([received, operation]) => ({ day: received, operation })),
      day,
    );
    return reminders.length === 0 ? [] : [`${String(day)}: ${reminders.map(({ member, dueOn }) => `${member} due ${String(dueOn)}`).join(', ')}`];
  });

describe('automaticReminders', () => {
  it('reminds from the second day to the sixth, then from the seventh to the ninth, then no more', () => {
    expect(calendar([[0, version(pizzas([agathe, basile, firmin, free(isidore)]))]])).toStrictEqual([
      '2: isidore due 2',
      '3: isidore due 2',
      '4: isidore due 2',
      '5: isidore due 2',
      '6: isidore due 2',
      '7: isidore due 7',
      '8: isidore due 7',
      '9: isidore due 7',
    ]);
  });

  it('reminds nobody of a complete expense, a deleted one, nor of no version at all', () => {
    expect(calendar([[0, version(pizzas([agathe, basile, firmin, isidore]))]])).toStrictEqual([]);
    expect(
      calendar([
        [0, version(pizzas([agathe, basile, firmin, free(isidore)]))],
        [1, deletion()],
      ]),
    ).toStrictEqual([]);
    expect(automaticReminders([], 2)).toStrictEqual([]);
  });

  it('keeps counting the days while the others answer or correct something else, for whoever still misses', () => {
    const reminded = calendar([
      [0, version(pizzas([agathe, basile, free(firmin), free(isidore)]))],
      [3, version(pizzas([agathe, basile, firmin, free(isidore)]), 'firmin')],
    ]);
    expect(reminded.slice(0, 3)).toStrictEqual(['2: firmin due 2, isidore due 2', '3: isidore due 2', '4: isidore due 2']);
    expect(reminded.at(-1)).toBe('9: isidore due 7');
  });

  it('starts again for who loses their dish, not for the others', () => {
    const reminded = calendar([
      [0, version(pizzas([agathe, basile, firmin, free(isidore)]))],
      [5, version(pizzas([agathe, basile, free(firmin), free(isidore)]))],
    ]);
    expect(reminded.find((line) => line.includes('firmin due 7'))).toBe('7: firmin due 7, isidore due 7');
    expect(reminded.find((line) => line.includes('firmin due 12'))).toBe('12: firmin due 12');
    expect(reminded.at(-1)).toBe('14: firmin due 12');
  });

  it('starts from the day a participant is added', () => {
    const reminded = calendar([
      [0, version(pizzas([agathe, basile, free(firmin)], ['agathe', 'basile', 'firmin']))],
      [4, version(pizzas([agathe, basile, free(firmin)]))],
    ]);
    expect(reminded.find((line) => line.includes('isidore'))).toBe('6: firmin due 2, isidore due 6');
  });

  it('starts again once complete then to complete, and once restored after a deletion', () => {
    const waiting = () => version(pizzas([agathe, basile, firmin, free(isidore)]));
    for (const between of [version(pizzas([agathe, basile, firmin, isidore])), deletion()]) {
      expect(
        calendar([
          [0, waiting()],
          [1, between],
          [4, waiting()],
        ])[0],
      ).toBe('6: isidore due 6');
    }
  });

  it('reminds everyone but the last author of what is left once nobody misses, counted from then', () => {
    const left = pizzas([agathe, basile, firmin, dish('tiramisu', 530, 'isidore')]);
    const reminded = calendar([
      [0, version(pizzas([agathe, basile, firmin, free(isidore)]))],
      [4, version(left, 'isidore')],
    ]);
    expect(reminded).toStrictEqual([
      '2: isidore due 2',
      '3: isidore due 2',
      '6: agathe due 6, basile due 6, firmin due 6',
      '7: agathe due 6, basile due 6, firmin due 6',
      '8: agathe due 6, basile due 6, firmin due 6',
      '9: agathe due 6, basile due 6, firmin due 6',
      '10: agathe due 6, basile due 6, firmin due 6',
      '11: agathe due 11, basile due 11, firmin due 11',
      '12: agathe due 11, basile due 11, firmin due 11',
      '13: agathe due 11, basile due 11, firmin due 11',
    ]);
  });
});

describe('the schemas of the reminders', () => {
  it('take who asks and answer in numbers, nothing else', () => {
    expect(reminderRequestSchema.safeParse({ member: 'basile' }).success).toBe(true);
    expect(reminderRequestSchema.safeParse({ member: 'basile', to: 'isidore' }).success).toBe(false);
    const state = { reachable: 2, remindedToday: 1, withoutNotifications: 1 };
    expect(remindersResponseSchema.safeParse(state).success).toBe(true);
    expect(remindersResponseSchema.safeParse({ ...state, members: ['isidore'] }).success).toBe(false);
    expect(remindersResponseSchema.parse({ ...state, remindersOff: 1 })).toStrictEqual({ ...state, remindersOff: 1 });
    expect(remindedResponseSchema.parse({ ...state, sent: 1 })).toStrictEqual({ ...state, sent: 1 });
  });
});
