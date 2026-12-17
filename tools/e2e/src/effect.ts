import { computeEffect, type Effect, type Entry, type OperationId } from '@la-pince/core';

/** The effect of an operation a scenario expects to count; an expense to complete, which has none, fails it. */
export function effectOf(id: OperationId, entry: Entry): Effect {
  const effect = computeEffect(id, entry);
  if (effect === undefined) {
    throw new Error(`The expense ${id} is still to complete`);
  }
  return effect;
}
