import { describe, expect, it } from 'vitest';

import { balanceOf, balanceOn, centsOf, heading, keeps, reference, stats, tagStats } from './reference.ts';

// Anchors of the reference itself. The balances and the totals of the expenses and of the reimbursements are known outside this code (checked
// against Tricount, and by the import's test), so that a mistake in the reading of the corpus fails here rather than lining up with the same
// mistake in the app; the other figures are those of the mockups, which only keep the reference from drifting.
describe('the reference figures of the demo corpus', () => {
  it('reads amounts in cents from their digits', () => {
    expect(centsOf('-32.00')).toBe(3_200);
    expect(centsOf('-0.07')).toBe(7);
    expect(centsOf('0.00')).toBe(0);
    expect(() => centsOf('-3.5')).toThrow();
  });

  it('reads 14 members of distinct names, 250 expenses and 16 reimbursements, shares adding up to the total', () => {
    expect(new Set(reference.members).size).toBe(14);
    expect(reference.operations.filter((operation) => operation.spending)).toHaveLength(250);
    expect(reference.operations.filter((operation) => !operation.spending)).toHaveLength(16);
    const totalOf = (spending: boolean) =>
      reference.operations.filter((operation) => operation.spending === spending).reduce((sum, operation) => sum + operation.total, 0);
    expect([totalOf(true), totalOf(false)]).toStrictEqual([1_022_689, 113_119]);
    for (const operation of reference.operations) {
      expect([...operation.shares.values()].reduce((total, amount) => total + amount, 0)).toBe(operation.total);
    }
  });

  it('gives the balances checked against Tricount', () => {
    // The same as the conversion's test in the core, itself checked against a computation made outside the repo.
    expect(balanceOf('Agathe')).toBe(-9_910);
    expect(balanceOf('Gaspard')).toBe(13_923);
    expect(reference.members.reduce((total, member) => total + balanceOf(member), 0)).toBe(0);
  });

  it('gives the balance at the end of a day, from the beginning of the group, its last day that of the screen of the balances', () => {
    for (const member of reference.members) {
      expect(balanceOn(member, '2026-11-25')).toBe(balanceOf(member));
    }
    // The figures of the mockups: the first day of « 12 mois » seen from 29 November 2026 keeps the beers of the 25th, and my lowest point.
    expect(['Agathe', 'Eulalie', 'Basile'].map((member) => balanceOn(member, '2025-11-30'))).toStrictEqual([0, 1_394, -797]);
    expect(balanceOn('Agathe', '2026-06-27')).toBe(-33_057);
    expect(balanceOn('Agathe', '2025-11-24')).toBe(0);
    // An operation a scenario adds counts from its day on.
    const added = [{ title: 'Ski', day: '2027-01-15', spending: true, total: 12_000, payer: 'Gaspard', shares: new Map([['Agathe', 12_000]]) }];
    expect([balanceOn('Agathe', '2026-11-29', added), balanceOn('Agathe', '2027-01-15', added)]).toStrictEqual([-9_910, -9_910 - 12_000]);
  });

  it('gives the group total, Agathe’s share and what she paid', () => {
    const all = stats({}, 'Agathe', 'Agathe', '2026-11-29');
    expect(all.figures).toStrictEqual({ total: 1_022_689, count: 250, share: 216_491, percent: 21, paid: 294_501, paidCount: 67 });
    expect(all.months).toHaveLength(13);
    expect(all.months.reduce((total, [, spent]) => total + spent, 0)).toBe(all.figures.total);
    expect(all.months.reduce((total, [, , share]) => total + share, 0)).toBe(all.figures.share);
    expect(all.members.reduce((total, [, paid]) => total + paid, 0)).toBe(all.figures.total);
    expect(all.members.reduce((total, [, , share]) => total + share, 0)).toBe(all.figures.total);
    // What I paid for the others adds up to what I advanced beyond my share.
    expect(all.partners.reduce((total, [, , paidFor]) => total + paidFor, 0)).toBe(226_425);
    expect(all.sizes).toStrictEqual([
      [41, 16],
      [68, 27],
      [64, 26],
      [63, 25],
      [14, 6],
    ]);
    expect([all.median, all.mean]).toStrictEqual([3_000, 4_091]);
    expect(heading({ paidByMe: true }, 'Agathe')).toStrictEqual({ label: "J'ai payé", amount: 294_501, count: 67, detail: 226_425 });
    expect(heading({ involvesMe: true }, 'Agathe')).toStrictEqual({ label: 'Ma part', amount: 216_491, count: 162, detail: 700_953 });
    // A deleted operation shown beside them: the same figures, named as leaving it out.
    expect(heading({ involvesMe: true, deletedShown: true }, 'Agathe')).toStrictEqual({
      label: 'Ma part, hors supprimées',
      amount: 216_491,
      count: 162,
      detail: 700_953,
    });
    expect(heading({ deletedShown: true }, 'Agathe')).toMatchObject({ label: 'Total, hors supprimées', count: 250, amount: 1_022_689 });
  });

  it('counts the operations a scenario adds in the balances and the block « Par étiquette »', () => {
    const added = [{ title: 'Raclette', day: '2026-12-01', spending: true, total: 3_000, payer: 'Agathe', shares: new Map([['Basile', 3_000]]) }];
    expect([balanceOf('Agathe', added), balanceOf('Basile', added) - balanceOf('Basile')]).toStrictEqual([-9_910 + 3_000, -3_000]);
    expect(tagStats({}, 'Agathe', [['raclette', 'Savoie']], 'Sans catégorie', added)).toStrictEqual([
      ['Savoie', 1, 3_000, 'under1'],
      ['Sans catégorie', 250, 1_022_689, 100],
    ]);
  });

  it('keeps by the filter: « Me concerne » and me as the payer both met, the search any case and accents, the days bounds included', () => {
    const operation = { title: 'Crêpes', day: '2026-10-15', spending: true, total: 1_000, payer: 'Basile', shares: new Map([['Agathe', 1_000]]) };
    expect(keeps(operation, { involvesMe: true }, 'Agathe')).toBe(true);
    expect(keeps(operation, { involvesMe: true, paidByMe: true }, 'Agathe')).toBe(false);
    expect(keeps(operation, { paidByMe: true }, 'Agathe')).toBe(false);
    expect(keeps(operation, { payer: 'Basile' }, 'Agathe')).toBe(true);
    expect(keeps(operation, { payer: 'Agathe' }, 'Agathe')).toBe(false);
    expect(keeps(operation, { search: ' CREPE ' }, 'Agathe')).toBe(true);
    expect(keeps(operation, { from: '2026-10-15', to: '2026-10-15' }, 'Agathe')).toBe(true);
    expect(keeps(operation, { from: '2026-10-16' }, 'Agathe')).toBe(false);
    expect(keeps(operation, { since: '2026-10-15' }, 'Agathe')).toBe(true);
    expect(keeps(operation, { since: '2026-10-16' }, 'Agathe')).toBe(false);
    expect(keeps(operation, { involved: ['Agathe'] }, 'Agathe')).toBe(true);
    expect(keeps(operation, { involved: ['Agathe', 'Basile'] }, 'Agathe')).toBe(false);
    expect(keeps(operation, { minTotal: 1_000, maxTotal: 1_000 }, 'Agathe')).toBe(true);
    expect(keeps(operation, { minTotal: 1_001 }, 'Agathe')).toBe(false);
    expect(keeps(operation, { maxTotal: 999 }, 'Agathe')).toBe(false);
  });

  it('counts « 12 mois » without a filter set: the heading stays my balance, the expense of the first day before them left out', () => {
    // On the last day of the corpus, the 12 months start the day after its first: one expense before them, the next on 6 December.
    const last12 = stats({ since: '2025-11-26' }, 'Agathe', 'Agathe', '2026-11-25');
    expect([last12.figures.total, last12.figures.count]).toStrictEqual([1_020_699, 249]);
    expect(last12.span).toStrictEqual({ from: '2025-12-06' });
    expect(heading({ since: '2025-11-26' }, 'Agathe')).toStrictEqual({ kind: 'balance', balance: balanceOf('Agathe') });
  });
});
