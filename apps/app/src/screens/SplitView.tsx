import { type ReactNode, useId } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { type DetailHeading, type DetailLine, detailSplit, type WaitingItem, waitingSplit } from '../model/detailSplit.ts';
import { isToComplete, type OperationView, type ShownOperation, type WaitingExpense } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import { weightToInput } from '../model/operationForm.ts';
import { Avatar } from './Avatar.tsx';
import { AvatarStack, UnknownMember } from './AvatarStack.tsx';
import layout from './Layout.module.css';
import operations from './Operations.module.css';
import styles from './SplitView.module.css';
import { type GroupView, joinNames, meFirst, meLast, memberOf, shortName } from './view.ts';

/**
 * The split of an operation, read only, as the split's step of the form shows it (decision `docs/decisions/detail-et-historique.md`, point 4): its
 * separate amounts first, then what is left and how, then each member with their shares or amount typed, their total and their part apart. A
 * reimbursement to a single member has none, its sentence saying it all. An expense to complete has no total of each yet: what was entered.
 */
export function SplitView({ view, operation }: { readonly view: GroupView; readonly operation: ShownOperation }): ReactNode {
  return isToComplete(operation) ? <Entered view={view} operation={operation} /> : <Shared view={view} operation={operation} />;
}

/** The separate amounts, those nobody took said « à attribuer », then who has an amount of their own and who still has nothing. */
function Entered({ view, operation }: { readonly view: GroupView; readonly operation: WaitingExpense }) {
  const titleId = useId();
  const { items, lines } = waitingSplit(operation);
  return (
    <section className={operations.detailSection} aria-labelledby={titleId}>
      <h3 id={titleId} className={operations.sectionTitle}>
        {m.operation_split()}
      </h3>
      {items.length > 0 ? <Items view={view} items={items} /> : null}
      {lines.length > 0 ? (
        <ul className={operations.card} aria-label={m.operation_split_lines()}>
          {meFirst(view, lines, (line) => line.member).map(({ member, amount }) => (
            <li key={member} className={member === view.me ? `${operations.row ?? ''} ${operations.mineRow ?? ''}` : operations.row}>
              <Avatar member={memberOf(view, member)} view={view} />
              <span className={operations.rowName}>{shortName(view, member)}</span>
              {amount === undefined ? (
                <span className={styles.toComplete}>{m.operation_line_to_complete()}</span>
              ) : (
                <span className={operations.rowAmount}>{formatCents(amount)}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Shared({ view, operation }: { readonly view: GroupView; readonly operation: OperationView }) {
  const titleId = useId();
  const { items, heading, lines } = detailSplit(operation);
  if (operation.kind === 'reimbursement' && lines.length < 2) {
    return null;
  }
  return (
    <section className={operations.detailSection} aria-labelledby={titleId}>
      <h3 id={titleId} className={operations.sectionTitle}>
        {m.operation_split()}
      </h3>
      {items.length > 0 ? <Items view={view} items={items} /> : null}
      {heading === undefined ? null : (
        <div className={styles.headingRow}>
          <p className={styles.heading}>{headingText(view, heading)}</p>
          <span className={styles.totalColumn} aria-hidden="true">
            {m.form_total_column()}
          </span>
        </div>
      )}
      <ul className={operations.card} aria-label={m.operation_split_lines()}>
        {meFirst(view, lines, (line) => line.member).map((line) => (
          <Line key={line.member} view={view} line={line} income={operation.kind === 'income'} />
        ))}
      </ul>
    </section>
  );
}

/** The separate amounts of an operation, under « À part ». */
function Items({ view, items }: { readonly view: GroupView; readonly items: readonly WaitingItem[] }) {
  return (
    <>
      <p className={styles.subtitle} aria-hidden="true">
        {m.operation_split_apart()}
      </p>
      <ul className={operations.card} aria-label={m.operation_items()}>
        {items.map((item, index) => {
          const members = meFirst(view, item.members, (member) => member);
          const [alone] = members;
          return (
            // eslint-disable-next-line react-x/no-array-index-key -- two separate amounts may be identical, and the list never reorders.
            <li key={index} className={operations.row}>
              {alone === undefined ? <UnknownMember /> : <AvatarStack members={members.map((member) => memberOf(view, member))} view={view} />}
              <span className={operations.rowName}>
                <span className={item.label === undefined ? styles.unnamed : undefined}>{item.label ?? m.operation_item_unnamed()}</span>
                {item.discount ? (
                  <>
                    {' '}
                    <span className={styles.discountTag}>{m.operation_discount()}</span>
                  </>
                ) : null}
                {item.description === undefined ? null : <span className={styles.sub}>{item.description}</span>}
                <span className={styles.sub}>
                  {alone === undefined ? (
                    <span className={styles.toComplete}>{m.ticket_to_assign()}</span>
                  ) : members.length === 1 || item.each === undefined ? (
                    m.operation_item_for({ name: joinNames(meLast(view, members).map((member) => shortName(view, member, 'object'))) })
                  ) : (
                    <>
                      {/* The avatars are not read: their names are, before each one's part. */}
                      <span className={layout.visuallyHidden}>
                        {m.operation_item_for({ name: joinNames(meLast(view, members).map((member) => shortName(view, member, 'object'))) })}{' '}
                      </span>
                      {(item.discount ? m.operation_discount_each : m.form_each)({ amount: formatCents(item.each) })}
                    </>
                  )}
                </span>
              </span>
              <span className={item.discount ? `${operations.rowAmount ?? ''} ${styles.discount ?? ''}` : operations.rowAmount}>
                {formatCents(item.amount)}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Line({ view, line, income }: { readonly view: GroupView; readonly line: DetailLine; readonly income: boolean }) {
  const qualifier =
    line.hundredths === undefined
      ? line.typed === undefined
        ? undefined
        : formatCents(line.typed)
      : (line.hundredths < 200 ? m.operation_share_one : m.operation_share_many)({ count: weightToInput(line.hundredths) });
  const sub = lineSub(view, line, income);
  return (
    <li className={line.member === view.me ? `${operations.row ?? ''} ${operations.mineRow ?? ''}` : operations.row}>
      <Avatar member={memberOf(view, line.member)} view={view} />
      <span className={operations.rowName}>
        <span>{shortName(view, line.member)}</span>
        {sub === '' ? null : <span className={styles.sub}>{sub}</span>}
      </span>
      {qualifier === undefined ? null : <span className={styles.qualifier}>{qualifier}</span>}
      <span className={operations.rowAmount}>{formatCents(line.total)}</span>
    </li>
  );
}

/**
 * Under a member's name: what the expense owes them, or what they owe on an income, their share being below zero; or their parts of the separate
 * amounts and of the discounts.
 */
function lineSub(view: GroupView, line: DetailLine, income: boolean): string {
  if (line.owed > 0) {
    const [mine, theirs] = income ? [m.operation_owes_me, m.operation_owes] : [m.operation_owed_me, m.operation_owed];
    return (line.member === view.me ? mine : theirs)({ amount: formatCents(line.owed) });
  }
  return [
    ...(line.separate > 0 ? [m.operation_separate({ amount: formatCents(line.separate) })] : []),
    ...(line.discount > 0 ? [m.operation_discount_part({ amount: formatCents(line.discount) })] : []),
  ].join(', ');
}

/** What the split's step would say above these lines, in one sentence. */
function headingText(view: GroupView, heading: DetailHeading): string {
  switch (heading.kind) {
    case 'equal': {
      const each =
        heading.low === heading.high
          ? formatCents(heading.low)
          : m.form_each_range({ low: formatCents(heading.low), high: formatCents(heading.high) });
      return m.operation_split_equal({ each });
    }
    case 'for':
      return m.operation_split_for({ name: shortName(view, heading.member, 'object') });
    case 'weights': {
      const count =
        heading.rest === undefined
          ? m.form_weights_count({ count: heading.weights })
          : m.form_rest_weights({ amount: formatCents(heading.rest), count: heading.weights });
      return heading.perShare === undefined ? count : `${count} ${m.form_rest_per_share({ amount: formatCents(heading.perShare) })}`;
    }
    case 'left': {
      const rest = m.form_rest({ amount: formatCents(heading.amount), count: String(heading.count) });
      return heading.each === undefined ? rest : `${rest} ${m.form_rest_each({ amount: formatCents(heading.each) })}`;
    }
    case 'amounts':
      return m.operation_split_amounts({ amount: formatCents(heading.amount) });
  }
}
