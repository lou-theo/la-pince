import type { ReactNode } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import type { Standing } from '../model/balances.ts';
import type { ListHeading as Heading } from '../model/listFilter.ts';
import { formatCents } from '../model/money.ts';
import { Chevron } from './Chevron.tsx';
import styles from './ListHeading.module.css';

/** Above a filtered list: what it adds up to at the left, and my share of it at the right when expenses are counted. */
export function ListHeading({ heading }: { readonly heading: Exclude<Heading, { kind: 'balance' }> }): ReactNode {
  if (heading.kind === 'none') {
    return null;
  }
  return (
    // Not a heading: the days of the list are the headings under the band.
    <div className={styles.figures} role="group" aria-label={m.list_figures()}>
      {rows(heading).map((figures) => (
        <div key={figures[0]?.label} className={styles.row}>
          {figures.map(({ label, amount }) => (
            <p key={label} className={styles.figure}>
              <span className={styles.label}>{label}</span>
              <span className={styles.amount}>{formatCents(amount)}</span>
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}

interface Figure {
  readonly label: string;
  readonly amount: number;
}

function rows(heading: Exclude<Heading, { kind: 'none' | 'balance' }>): readonly (readonly Figure[])[] {
  // « Total · 3 dépenses, hors supprimées » when deleted operations show among those the figure counts, which it never counts.
  const total = (counted: string, amount: number): Figure => {
    const label = m.list_figure_total({ counted });
    return { label: heading.deletedAside ? m.list_figure_deleted_aside({ label }) : label, amount };
  };
  switch (heading.kind) {
    case 'spending':
      return [[total(expenses(heading.count), heading.total), { label: m.list_figure_share(), amount: heading.share }]];
    case 'waiting':
      return [[total(expenses(heading.count), heading.total)]];
    case 'apart': {
      const { reimbursements, incomes } = heading;
      // Each with its own amount: they are never added together.
      return [
        ...(reimbursements.count === 0
          ? []
          : [
              [
                total(
                  reimbursements.count === 1
                    ? m.list_figure_reimbursements_count_one()
                    : m.list_figure_reimbursements_count({ count: String(reimbursements.count) }),
                  reimbursements.total,
                ),
              ],
            ]),
        ...(incomes.count === 0
          ? []
          : [
              [
                total(
                  incomes.count === 1 ? m.list_figure_incomes_count_one() : m.list_figure_incomes_count({ count: String(incomes.count) }),
                  incomes.total,
                ),
              ],
            ]),
      ];
    }
  }
}

const expenses = (count: number) => (count === 1 ? m.list_figure_expenses_one() : m.list_figure_expenses({ count: String(count) }));

/** Over the list without a filter: my balance in a sentence, whose words and color say the side, leading to the balances. */
export function BalanceLine({ balance, standing }: { readonly balance: number; readonly standing: Standing }): ReactNode {
  const amount = formatCents(Math.abs(balance));
  const sentence =
    standing === 'owes' ? m.list_balance_owes({ amount }) : standing === 'ahead' ? m.list_balance_ahead({ amount }) : m.list_balance_settled();
  return (
    // Named in full: a screen reader would join the sentence and « Soldes » into one, and a name of « Soldes » alone would be the tab's.
    <Link className={styles.balance} href="/soldes" aria-label={m.list_balance_link({ balance: sentence })}>
      <span className={`${styles.sentence ?? ''} ${styles[standing] ?? ''}`}>{sentence}</span>
      <span className={styles.more}>
        {m.balances_title()}
        <Chevron />
      </span>
    </Link>
  );
}
