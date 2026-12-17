import type { ReactNode } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import type { Standing } from '../model/balances.ts';
import type { ListHeading as Heading } from '../model/listFilter.ts';
import { formatCents } from '../model/money.ts';
import { Chevron } from './Chevron.tsx';
import styles from './ListHeading.module.css';

/** Above the list: my balance leading to the balances without a filter, or what a filtered list adds up to, its first figure chosen by the filter. */
export function ListHeading({ heading }: { readonly heading: Heading }): ReactNode {
  switch (heading.kind) {
    case 'none':
      return null;
    case 'balance':
      return <BalanceLine balance={heading.balance} standing={heading.standing} />;
    case 'share':
      return (
        <Figures
          label={aside(m.list_figure_share(), heading.deletedAside)}
          amount={heading.share}
          details={[counted(heading), m.list_figure_total_of({ amount: formatCents(heading.total) })]}
        />
      );
    case 'paid':
      return (
        <Figures
          label={aside(m.list_figure_paid(), heading.deletedAside)}
          amount={heading.paid}
          details={[counted(heading), m.list_figure_for_others({ amount: formatCents(heading.forOthers) })]}
        />
      );
    case 'total':
      return (
        <Figures
          label={aside(m.list_figure_total(), heading.deletedAside)}
          amount={heading.total}
          details={[counted(heading), m.list_figure_my_share({ amount: formatCents(heading.share) })]}
        />
      );
    case 'waiting':
      return (
        <Figures
          label={aside(m.list_figure_waiting(), heading.deletedAside)}
          amount={heading.total}
          details={[expenses(heading.count), ...mineToComplete(heading)]}
        />
      );
    case 'apart': {
      const { reimbursements, incomes, deletedAside, toComplete } = heading;
      // On a line of its own, naming the expenses: after « 2 remboursements » alone, it would be read of them. Once, under the last of the two.
      const andExpenses =
        toComplete === 0
          ? []
          : [toComplete === 1 ? m.list_figure_and_expenses_to_complete_one() : m.list_figure_and_expenses_to_complete({ count: String(toComplete) })];
      return (
        // One group for both, each with its own amount: they are never added together.
        <FiguresGroup>
          {reimbursements.count === 0 ? null : (
            <Figure
              label={aside(m.list_figure_reimbursements(), deletedAside)}
              amount={reimbursements.total}
              details={[
                reimbursements.count === 1
                  ? m.list_figure_reimbursements_count_one()
                  : m.list_figure_reimbursements_count({ count: String(reimbursements.count) }),
                ...(incomes.count === 0 ? andExpenses : []),
              ]}
            />
          )}
          {incomes.count === 0 ? null : (
            <Figure
              label={aside(m.list_figure_incomes(), deletedAside)}
              amount={incomes.total}
              details={[
                incomes.count === 1 ? m.list_figure_incomes_count_one() : m.list_figure_incomes_count({ count: String(incomes.count) }),
                ...andExpenses,
              ]}
            />
          )}
        </FiguresGroup>
      );
    }
  }
}

function BalanceLine({ balance, standing }: { readonly balance: number; readonly standing: Standing }) {
  // Words say the side, so the amount goes without a sign.
  const amount = formatCents(Math.abs(balance));
  const sentence =
    standing === 'owes' ? m.list_balance_owes({ amount }) : standing === 'ahead' ? m.list_balance_ahead({ amount }) : m.list_balance_settled();
  // The amount stands out within the sentence: the compiled text is cut around it, where it appears once; none when settled.
  const at = sentence.indexOf(amount);
  return (
    // Named in full: a screen reader would join the sentence and « Soldes » into one, and a name of « Soldes » alone would be the tab's.
    <Link className={styles.balance} href="/soldes" aria-label={m.list_balance_link({ balance: sentence })}>
      <span className={styles.sentence}>
        {at === -1 ? (
          sentence
        ) : (
          <>
            {sentence.slice(0, at)}
            <span className={styles[standing]}>{amount}</span>
            {sentence.slice(at + amount.length)}
          </>
        )}
      </span>
      <span className={styles.more}>
        {m.balances_title()}
        <Chevron />
      </span>
    </Link>
  );
}

interface FigureProps {
  readonly label: string;
  readonly amount: number;
  readonly details: readonly string[];
}

function Figures(figure: FigureProps) {
  return (
    <FiguresGroup>
      <Figure {...figure} />
    </FiguresGroup>
  );
}

function FiguresGroup({ children }: { readonly children: ReactNode }) {
  return (
    // Not a heading: the days of the list are the headings under the band.
    <div className={styles.figures} role="group" aria-label={m.list_figures()}>
      {children}
    </div>
  );
}

function Figure({ label, amount, details }: FigureProps) {
  return (
    <>
      <p className={styles.headline}>
        <span className={styles.label}>{label}</span>
        <span className={styles.amount}>{formatCents(amount)}</span>
      </p>
      <p className={styles.details}>
        {details.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </p>
    </>
  );
}

/** « Total, hors supprimées » when deleted operations show among those the figure counts, which it never counts. */
const aside = (label: string, deletedAside: boolean) => (deletedAside ? m.list_figure_deleted_aside({ label }) : label);

const expenses = (count: number) => (count === 1 ? m.list_figure_expenses_one() : m.list_figure_expenses({ count: String(count) }));

/** « 3 dépenses, et 1 à compléter »: those the figures add up, then those they leave out. */
const counted = ({ count, toComplete }: { readonly count: number; readonly toComplete: number }) =>
  toComplete === 0 ? expenses(count) : m.list_figure_and_to_complete({ expenses: expenses(count), count: String(toComplete) });

/** How many of the expenses to complete expect me, no line for none. */
const mineToComplete = ({ count, mine }: { readonly count: number; readonly mine: number }) =>
  mine === 0 ? [] : [count === 1 ? m.list_figure_waiting_mine_one() : m.list_figure_waiting_mine({ count: String(mine) })];
