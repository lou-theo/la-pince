import type { MemberId } from '@la-pince/core';
import { type ReactNode, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents, formatWholeEuros } from '../model/money.ts';
import { type BlockFigures, countPercents, firstRows, SIZE_BOUNDS } from '../model/stats.ts';
import { sizeTarget } from '../model/statsLinks.ts';
import { lowerFirst } from '../model/tags.ts';
import { Avatar } from './Avatar.tsx';
import { keepTouch, StatsLink, touchGroup, useChartTouch, useStatsLink } from './chartTouch.tsx';
import styles from './StatsBlocks.module.css';
import { type ChartColor, StatsCard, StatsTable } from './StatsCard.tsx';
import { type GroupView, memberOf, shortName } from './view.ts';

interface BlockProps {
  readonly view: GroupView;
  /** The person shown, whose row is in bold and always in sight. */
  readonly person: MemberId;
  readonly figures: BlockFigures;
}

// Rows shown before « Voir les N membres ».
const PAID_ROWS = 8;
const PARTNER_ROWS = 5;

/**
 * What each member paid and their share, two bars a member, on one scale for the block; a row touched shows its amounts to the cent and the link
 * to the expenses the member paid.
 */
export function PaidAndShares({ view, person, figures }: BlockProps): ReactNode {
  const [open, setOpen] = useState(false);
  const rows = open ? figures.members : firstRows(figures.members, PAID_ROWS, (row) => row.member === person);
  const { touched, buttonProps } = useChartTouch(
    'paid',
    rows.map((row) => row.member),
    'vertical',
  );
  const link = useStatsLink();
  const scale = Math.max(...figures.members.map((row) => Math.max(row.paid, row.share)));
  const touchedRow = rows.find((row) => row.member === touched);
  const room = roomOf(
    figures.members.flatMap((row) => [row.paid, row.share]),
    touchedRow === undefined ? [] : [touchedRow.paid, touchedRow.share],
  );
  const title = m.stats_paid_title();
  return (
    <StatsCard
      title={title}
      legend={[
        { color: 'paid', label: m.stats_legend_paid() },
        { color: 'share', label: m.stats_legend_their_share() },
      ]}
    >
      <ul className={`${styles.people ?? ''} ${touched === undefined ? '' : (styles.dimmed ?? '')}`} {...touchGroup('paid')}>
        {rows.map((row) => {
          const on = row.member === touched;
          const name = shortName(view, row.member);
          return (
            <li
              key={row.member}
              className={`${styles.touchable ?? ''} ${row.member === person ? (styles.chosen ?? '') : ''} ${on ? (styles.touched ?? '') : ''}`}
              {...(on ? keepTouch : {})}
            >
              <button
                className={styles.row}
                aria-label={m.stats_paid_row({ name, paid: formatCents(row.paid), share: formatCents(row.share) })}
                {...buttonProps(row.member)}
              >
                <Avatar member={memberOf(view, row.member)} view={view} />
                <span className={styles.name}>{name}</span>
                <Bars
                  scale={scale}
                  room={room}
                  cents={on}
                  bars={[
                    ['paid', row.paid],
                    ['share', row.share],
                  ]}
                />
              </button>
              {on ? (
                <span className={styles.inRow}>
                  <StatsLink
                    link={link({ kind: 'payer', member: row.member })}
                    text={(count) =>
                      row.member === view.me
                        ? count === 1
                          ? m.stats_paid_link_mine_one()
                          : m.stats_paid_link_mine({ count: String(count) })
                        : count === 1
                          ? m.stats_paid_link_other_one({ name })
                          : m.stats_paid_link_other({ count: String(count), name })
                    }
                  />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <More count={figures.members.length} limit={PAID_ROWS} open={open} onToggle={setOpen} />
      <StatsTable
        caption={title}
        head={[m.stats_member(), m.stats_legend_paid(), m.stats_legend_their_share()]}
        rows={figures.members.map((row) => ({
          key: row.member,
          cells: [shortName(view, row.member), formatCents(row.paid), formatCents(row.share)],
        }))}
      />
    </StatsCard>
  );
}

/**
 * The other members the person shown shares expenses with: how many, and what each advanced for the other; a row touched shows its amounts to the
 * cent and the link to the expenses both have a share of.
 */
export function Partners({ view, person, figures }: BlockProps): ReactNode {
  const [open, setOpen] = useState(false);
  const isMe = person === view.me;
  const name = memberOf(view, person).name;
  const title = isMe ? m.stats_partners_title_mine() : m.stats_partners_title_other({ name });
  const rows = open ? figures.partners : figures.partners.slice(0, PARTNER_ROWS);
  const { touched, buttonProps } = useChartTouch(
    'partners',
    rows.map((row) => row.member),
    'vertical',
  );
  const link = useStatsLink();
  if (figures.partners.length === 0) {
    return (
      <StatsCard title={title} note={m.stats_partners_none()}>
        {null}
      </StatsCard>
    );
  }
  const count = String(figures.involved);
  // None when the person shown only paid for others, without a share of their own.
  const note =
    figures.involved === 0
      ? undefined
      : figures.involved === 1
        ? isMe
          ? m.stats_partners_note_mine_one()
          : m.stats_partners_note_other_one()
        : isMe
          ? m.stats_partners_note_mine({ count })
          : m.stats_partners_note_other({ count });
  const paidFor = isMe ? m.stats_partners_paid_for_mine() : m.stats_partners_paid_for_other({ name });
  const paidBy = isMe ? m.stats_partners_paid_by_mine() : m.stats_partners_paid_by_other({ name });
  const scale = Math.max(...figures.partners.map((row) => Math.max(row.paidFor, row.paidBy)));
  const touchedRow = rows.find((row) => row.member === touched);
  const room = roomOf(
    figures.partners.flatMap((row) => [row.paidFor, row.paidBy]),
    touchedRow === undefined ? [] : [touchedRow.paidFor, touchedRow.paidBy],
  );
  return (
    <StatsCard
      title={title}
      note={note}
      legend={[
        { color: 'paid', label: paidFor },
        { color: 'share', label: paidBy },
      ]}
    >
      <ul className={`${styles.people ?? ''} ${touched === undefined ? '' : (styles.dimmed ?? '')}`} {...touchGroup('partners')}>
        {rows.map((row) => {
          const on = row.member === touched;
          const partner = shortName(view, row.member);
          return (
            <li key={row.member} className={`${styles.touchable ?? ''} ${on ? (styles.touched ?? '') : ''}`} {...(on ? keepTouch : {})}>
              <button
                className={styles.row}
                aria-label={m.stats_partners_row({
                  name: partner,
                  common: expenses(row.common),
                  paidFor: lowerFirst(paidFor),
                  paidForAmount: formatCents(row.paidFor),
                  paidBy: lowerFirst(paidBy),
                  paidByAmount: formatCents(row.paidBy),
                })}
                {...buttonProps(row.member)}
              >
                <Avatar member={memberOf(view, row.member)} view={view} />
                <span className={`${styles.name ?? ''} ${styles.twoLines ?? ''}`}>
                  {partner}
                  <span className={styles.count}>{expenses(row.common)}</span>
                </span>
                <Bars
                  scale={scale}
                  room={room}
                  cents={on}
                  bars={[
                    ['paid', row.paidFor],
                    ['share', row.paidBy],
                  ]}
                />
              </button>
              {on ? (
                <span className={styles.inRow}>
                  <StatsLink
                    link={link({ kind: 'involved', members: [person, row.member] })}
                    // Mine with anyone, or another's with me: ours.
                    text={(shared) => inCommon(isMe || row.member === view.me, shared)}
                  />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <More count={figures.partners.length} limit={PARTNER_ROWS} open={open} onToggle={setOpen} />
      <StatsTable
        caption={title}
        head={[m.stats_member(), m.stats_partners_common(), paidFor, paidBy]}
        rows={figures.partners.map((row) => ({
          key: row.member,
          cells: [shortName(view, row.member), String(row.common), formatCents(row.paidFor), formatCents(row.paidBy)],
        }))}
      />
    </StatsCard>
  );
}

/**
 * How many expenses of each size, a band cut in proportion, then a line a size; a line touched, or its segment of the band at the finger, shows
 * the link to its expenses.
 */
export function ExpenseSizes({ figures }: { readonly figures: BlockFigures }): ReactNode {
  const title = m.stats_sizes_title();
  const percents = countPercents(figures.sizes);
  const sizes = figures.sizes.map((count, index) => ({
    key: String(index),
    count,
    label: sizeLabel(index),
    percent: percentText(percents[index]),
  }));
  const { touched, buttonProps } = useChartTouch(
    'sizes',
    sizes.map((size) => size.key),
    'vertical',
  );
  const link = useStatsLink();
  const dimmed = touched === undefined ? '' : (styles.dimmed ?? '');
  return (
    <StatsCard title={title} note={m.stats_sizes_note({ median: formatCents(figures.median), mean: formatCents(figures.mean) })}>
      {/* Hidden from screen readers and the tab key: the lines are their way in. */}
      <div className={`${styles.band ?? ''} ${dimmed}`} aria-hidden="true">
        {sizes.map(({ key, count }, index) =>
          count === 0 ? null : (
            <span
              key={key}
              className={`${styles[`size${String(index)}`] ?? ''} ${key === touched ? (styles.touched ?? '') : ''}`}
              style={{ flexGrow: count }}
              onClick={buttonProps(key).onClick}
              {...keepTouch}
            />
          ),
        )}
      </div>
      <ul className={`${styles.sizes ?? ''} ${dimmed}`} {...touchGroup('sizes')}>
        {sizes.map(({ key, count, label, percent }, index) => {
          const on = key === touched;
          return (
            <li key={key} className={`${styles.touchable ?? ''} ${on ? (styles.touched ?? '') : ''}`} {...(on ? keepTouch : {})}>
              <button className={styles.row} aria-label={m.stats_size_row({ size: label, count: expenses(count), percent })} {...buttonProps(key)}>
                <span className={`${styles.swatch ?? ''} ${styles[`size${String(index)}`] ?? ''}`} aria-hidden="true" />
                <span className={styles.size}>{label}</span>
                <span className={styles.sizeCount}>{expenses(count)}</span>
                <span className={styles.percent}>{percent}</span>
              </button>
              {on ? (
                <span className={styles.inRow}>
                  <StatsLink link={link(sizeTarget(index))} text={theseExpenses} />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <StatsTable
        caption={title}
        head={[m.stats_size(), m.stats_size_expenses(), m.stats_size_percent_title()]}
        rows={sizes.map(({ count, label, percent }) => ({ key: label, cells: [label, String(count), percent] }))}
      />
    </StatsCard>
  );
}

/** « 0 dépense », « 1 dépense », « 12 dépenses ». */
export function expenses(count: number): string {
  return count === 0 ? m.stats_paid_none() : count === 1 ? m.list_figure_expenses_one() : m.list_figure_expenses({ count: String(count) });
}

/** The link of a partner touched: « Voir nos 3 dépenses en commun » when one of both is me, « Voir leurs 3 dépenses en commun » otherwise. */
function inCommon(ours: boolean, count: number): string {
  if (ours) {
    return count === 1 ? m.stats_partners_link_ours_one() : m.stats_partners_link_ours({ count: String(count) });
  }
  return count === 1 ? m.stats_partners_link_theirs_one() : m.stats_partners_link_theirs({ count: String(count) });
}

/** The link of a size or a tag touched: « Voir cette dépense », « Voir ces 12 dépenses ». */
export function theseExpenses(count: number): string {
  return count === 1 ? m.stats_expenses_link_one() : m.stats_expenses_link({ count: String(count) });
}

/** « 25 % », or « moins de 1 % » for a share above zero that rounds to nothing. */
export function percentText(percent: number | 'under1' | undefined): string {
  return percent === 'under1' ? m.stats_percent_under_one() : m.stats_percent({ percent: String(percent ?? 0) });
}

/** « Moins de 10 € », « 10 à 25 € », « 100 € et plus ». */
function sizeLabel(index: number): string {
  const from = [0, ...SIZE_BOUNDS][index] ?? 0;
  const to = SIZE_BOUNDS[index];
  if (index === 0) {
    return m.stats_size_below({ to: formatWholeEuros(to ?? 0) });
  }
  return to === undefined
    ? m.stats_size_above({ from: formatWholeEuros(from) })
    : m.stats_size_between({ from: formatWholeEuros(from, 'bare'), to: formatWholeEuros(to) });
}

/** An amount after its bar, in whole euros; « moins de 1 € » above zero, so that a bar never stands beside « 0 € ». */
function amountText(cents: number): string {
  return cents > 0 && cents < 50 ? m.stats_under_one_euro() : formatWholeEuros(cents);
}

/**
 * Characters of the longest amount of a block, which every bar of the block leaves room for: in whole euros, or to the cent for those of the row
 * touched (`touched`), so that the bars of the block keep one scale.
 */
function roomOf(amounts: readonly number[], touched: readonly number[]): number {
  return Math.max(...amounts.map((amount) => amountText(amount).length), ...touched.map((amount) => formatCents(amount).length));
}

/**
 * Amounts in whole euros, or to the cent (`cents`) for a row touched, each after a bar as long as its share of `scale`, out of the room the longest
 * amount (`room`, in characters) leaves; a bar above zero at least 2 px, none at zero or below (a share that discounts outweigh). The bars are hidden
 * from screen readers, which read the block's table.
 */
function Bars({
  bars,
  scale,
  room,
  cents = false,
}: {
  readonly bars: readonly (readonly [ChartColor, number])[];
  readonly scale: number;
  readonly room: number;
  readonly cents?: boolean;
}) {
  return (
    <span className={styles.bars}>
      {bars.map(([color, amount]) => (
        <span key={color} className={styles.barLine}>
          {amount <= 0 ? null : (
            <span
              className={`${styles.bar ?? ''} ${styles[color] ?? ''}`}
              style={{ width: `calc((100% - ${String(room)}ch - 0.375rem) * ${String(Math.round((amount * 10_000) / scale) / 10_000)})` }}
              aria-hidden="true"
            />
          )}
          <span className={styles.amount}>{cents ? formatCents(amount) : amountText(amount)}</span>
        </span>
      ))}
    </span>
  );
}

/** Unfolds a list cut to `limit` rows in place, and folds it back: « Voir les N membres », « Voir moins ». */
export function More({
  count,
  limit,
  open,
  onToggle,
}: {
  readonly count: number;
  readonly limit: number;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
}): ReactNode {
  if (count <= limit) {
    return null;
  }
  return (
    <button
      className={styles.more}
      type="button"
      aria-expanded={open}
      onClick={() => {
        onToggle(!open);
      }}
    >
      {open ? m.stats_less() : m.stats_more({ count: String(count) })}
    </button>
  );
}
