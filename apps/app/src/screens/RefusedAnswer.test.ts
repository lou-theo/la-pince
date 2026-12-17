import { type Conflict, conflictSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { testGroup } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';
import { conflictText } from './RefusedAnswer.tsx';
import type { GroupView } from './view.ts';

// I am Bruno (m2), in a group with Alice (m1) and Chloé (m3).
const view = { me: 'm2', members: testGroup.members } as unknown as GroupView;
const item = { id: 'i1', label: 'Calzone', amount: 1_250 };
const unnamed = { id: 'i1', amount: 1_250 };
const said = (conflict: object, dishesLeft = false) => {
  const element = document.createElement('p');
  element.textContent = conflictText(view, conflictSchema.parse(conflict), dishesLeft);
  return spokenText(element).replace(/\s+/g, ' ');
};

describe('why an answer was not added', () => {
  it.each<[string, { kind: Conflict['kind'] } & Record<string, unknown>]>([
    ['La dépense a changé entre-temps.', { kind: 'unknown_base' }],
    ['La dépense a changé entre-temps.', { kind: 'other' }],
    ['La dépense a été supprimée entre-temps.', { kind: 'deleted' }],
    ['Alice a supprimé la dépense entre-temps.', { kind: 'deleted', author: 'm1' }],
    ["J'ai supprimé la dépense entre-temps.", { kind: 'deleted', author: 'm2' }],
    ['Le montant est passé de 60,00 € à 62,00 €.', { kind: 'total_changed', before: 6_000, after: 6_200 }],
    ["« Calzone » n'est plus dans la dépense.", { kind: 'item_removed', item }],
    ["Un montant à part de 12,50 € n'est plus dans la dépense.", { kind: 'item_removed', item: unnamed }],
    ['« Calzone » est maintenant à 13,50 €.', { kind: 'item_price_changed', item, after: 1_350 }],
    ['Une remise de 5,00 € est maintenant à 6,00 €.', { kind: 'item_price_changed', item: { id: 'i1', amount: -500 }, after: -600 }],
    ['Alice a pris « Calzone » entre-temps.', { kind: 'item_taken', item, members: ['m1'] }],
    ['Alice et Chloé ont pris un montant à part de 12,50 € entre-temps.', { kind: 'item_taken', item: unnamed, members: ['m3', 'm1'] }],
    ['« Calzone » est maintenant à Alice et moi.', { kind: 'item_taken', item, members: ['m2', 'm1'] }],
    ["« Calzone » n'est plus à personne.", { kind: 'item_taken', item, members: [] }],
    ['Chloé ne partage plus la dépense.', { kind: 'member_removed', member: 'm3' }],
    ['Je ne partage plus la dépense.', { kind: 'member_removed', member: 'm2' }],
    ['La part de Alice a changé entre-temps.', { kind: 'already_answered', member: 'm1' }],
    ['Ma part a changé entre-temps.', { kind: 'already_answered', member: 'm2' }],
    ['Il reste 15,20 € à attribuer, pas 27,20 €.', { kind: 'not_enough_left', left: 1_520, asked: 2_720 }],
    ['Il ne reste plus rien à attribuer.', { kind: 'not_enough_left', left: 0, asked: 2_720 }],
    ['La part de Alice a changé entre-temps.', { kind: 'answered_since', members: ['m1'] }],
    ['Des parts ont changé entre-temps : Alice et Chloé.', { kind: 'answered_since', members: ['m1', 'm3'] }],
    ['Ma part a changé entre-temps.', { kind: 'answered_since', members: ['m2'] }],
    ['Des parts ont changé entre-temps : Alice et moi.', { kind: 'answered_since', members: ['m2', 'm1'] }],
    ['Le payeur ou le montant payé a changé entre-temps.', { kind: 'both_changed', field: 'payers' }],
    ["Le nom d'un plat a changé entre-temps.", { kind: 'both_changed', field: 'label', item }],
    ["La description d'un plat a changé entre-temps.", { kind: 'both_changed', field: 'description', item }],
    ['Les frais communs ont changé entre-temps.', { kind: 'both_changed', field: 'common', item }],
    ['Les captures ont changé entre-temps.', { kind: 'both_changed', field: 'captures' }],
    ['La répartition a été refaite entre-temps.', { kind: 'split_changed' }],
    ['La dépense a été complétée entre-temps.', { kind: 'completed_since' }],
  ])('%s', (text, conflict) => {
    expect(said(conflict)).toBe(text);
  });

  // The detail counts the dishes for nobody in what is left.
  it('says what is left apart from the dishes for nobody', () => {
    expect(said({ kind: 'not_enough_left', left: 0, asked: 500 }, true)).toBe('Hors montants à part, il ne reste plus rien à attribuer.');
    expect(said({ kind: 'not_enough_left', left: 300, asked: 500 }, true)).toBe('Hors montants à part, il reste 3,00 € à attribuer, pas 5,00 €.');
  });
});
