import type { MemberId } from '@la-pince/core';
import { type ReactNode, type RefObject, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { fullDay, monthDay, monthName } from '../model/dates.ts';
import { spendingFigures } from '../model/figures.ts';
import { filterOperations, isActive, type ListFilter } from '../model/listFilter.ts';
import { selectionOrder } from '../model/members.ts';
import { formatCents, formatWholeEuros } from '../model/money.ts';
import { chartTicks, type MonthFigures, monthLabels, monthlySpending, sharePercent, type StatsSpan, statsSpan } from '../model/stats.ts';
import { Avatar } from './Avatar.tsx';
import layout from './Layout.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import styles from './Statistics.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useToday } from './useToday.ts';
import { type GroupView, memberOf, shortName } from './view.ts';

interface StatisticsProps {
  readonly view: GroupView;
  /** The filters of the list, mine whoever is shown (docs/decisions/statistiques.md). */
  readonly filter: ListFilter;
  /** Whose share and payments the figures show: me, or a member of the group. */
  readonly person: MemberId;
}

/** The statistics tab: what the group spent over the operations my filters keep, and the share of `person`, in key figures and month by month. */
export function Statistics({ view, filter, person }: StatisticsProps): ReactNode {
  const today = useToday();
  const kept = useMemo(() => filterOperations(view.operations, filter, view.me, today), [view.operations, filter, view.me, today]);
  const figures = useMemo(() => spendingFigures(kept, person), [kept, person]);
  const span = useMemo(() => statsSpan(kept, filter.period, today), [kept, filter.period, today]);
  const months = useMemo(() => (span === undefined ? [] : monthlySpending(kept, person, span)), [kept, person, span]);
  if (span === undefined) {
    const empty = view.operations.length === 0 || !isActive(filter, view.me);
    return <p className={layout.muted}>{empty ? m.operations_empty() : kept.length === 0 ? m.filters_empty() : m.stats_only_reimbursements()}</p>;
  }
  const isMe = person === view.me;
  const name = memberOf(view, person).name;
  const percent = sharePercent(figures.share, figures.total);
  const shareLegend = isMe ? m.stats_legend_share_mine() : m.stats_legend_share_other({ name });
  return (
    <div className={styles.blocks}>
      <StatsCard label={m.stats_key_figures()}>
        <dl className={styles.total}>
          <dt className={styles.label}>{m.stats_spent()}</dt>
          <dd className={styles.big}>{formatCents(figures.total)}</dd>
          <dd className={styles.note}>{spanText(figures.count, span)}</dd>
        </dl>
        <dl className={styles.pair}>
          <div>
            <dt className={styles.label}>{isMe ? m.stats_share_mine() : m.stats_share_other()}</dt>
            <dd className={styles.figure}>{formatCents(figures.share)}</dd>
            <dd className={styles.note}>{percent === 'under1' ? m.stats_share_under_one() : m.stats_share_percent({ percent: String(percent) })}</dd>
          </div>
          <div>
            <dt className={styles.label}>{isMe ? m.stats_paid_mine() : m.stats_paid_other({ name })}</dt>
            <dd className={styles.figure}>{formatCents(figures.paid)}</dd>
            <dd className={styles.note}>
              {figures.paidCount === 0
                ? m.stats_paid_none()
                : figures.paidCount === 1
                  ? m.list_figure_expenses_one()
                  : m.list_figure_expenses({ count: String(figures.paidCount) })}
            </dd>
          </div>
        </dl>
      </StatsCard>
      <StatsCard
        title={m.stats_months_title()}
        legend={[
          { color: 'share', label: shareLegend },
          { color: 'rest', label: m.stats_legend_rest() },
        ]}
      >
        <MonthlyChart months={months} today={today} />
        {/* Within a hidden box: a table grows to its content whatever its own width, and would widen the page. */}
        <div className={layout.visuallyHidden}>
          <table>
            <caption>{m.stats_months_title()}</caption>
            <thead>
              <tr>
                <th scope="col">{m.stats_month()}</th>
                <th scope="col">{m.stats_spent()}</th>
                <th scope="col">{shareLegend}</th>
              </tr>
            </thead>
            <tbody>
              {months.map((month) => (
                <tr key={month.month}>
                  <th scope="row">{monthName(month.month, 'long')}</th>
                  <td>{formatCents(month.total)}</td>
                  <td>{formatCents(month.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </StatsCard>
    </div>
  );
}

/** « 250 dépenses depuis le 25 novembre 2025 », « 119 dépenses du 1 septembre au 29 novembre 2026 »: the year once, on the last day. */
function spanText(count: number, { from, to }: StatsSpan): string {
  if (to === undefined) {
    const day = fullDay(from);
    return count === 1 ? m.stats_count_since_one({ day }) : m.stats_count_since({ count: String(count), day });
  }
  if (to === from) {
    const day = fullDay(from);
    return count === 1 ? m.stats_count_on_one({ day }) : m.stats_count_on({ count: String(count), day });
  }
  const days = { from: monthDay(from, to), to: fullDay(to) };
  return count === 1 ? m.stats_count_between_one(days) : m.stats_count_between({ count: String(count), ...days });
}

/** A color of the charts, the same meaning on every block: what a member paid, a share, or the rest of the group. */
export type ChartColor = 'paid' | 'share' | 'rest';

interface StatsCardProps {
  /** The block's title, shown; or `label`, its name for a screen reader alone. */
  readonly title?: string;
  readonly label?: string;
  /** What each color of the block means, under its title. */
  readonly legend?: readonly { readonly color: ChartColor; readonly label: string }[];
  readonly children: ReactNode;
}

/** A block of the statistics: a white card, its title and the legend of its colors. */
export function StatsCard({ title, label, legend, children }: StatsCardProps): ReactNode {
  const titleId = useId();
  return (
    <section className={styles.card} {...(title === undefined ? { 'aria-label': label } : { 'aria-labelledby': titleId })}>
      {title === undefined ? null : (
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
      )}
      {legend === undefined ? null : (
        <ul className={styles.legend}>
          {legend.map((item) => (
            <li key={item.color}>
              <span className={`${styles.swatch ?? ''} ${styles[item.color] ?? ''}`} aria-hidden="true" />
              {item.label}
            </li>
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}

// Geometry of the chart of the months, in pixels: the scale's labels on the left, the bars over a base line, the months and the years under it.
const AXIS = 40;
const BASE = 166;
// The highest bar stops here, its amount above it.
const PEAK = 22.5;
const HEIGHT = 198;
const BAR = 14;
// Space between a share and the rest of the group above it.
const GAP = 2;
const RADIUS = 3;
// Months shown on the width of the card; more scroll sideways, the last month in view.
const MONTHS_IN_VIEW = 24;
// Width of the card on a phone of 390 px, until the card is measured.
const FALLBACK_WIDTH = 334;

const round = (value: number) => Math.round(value * 10) / 10;

/** A bar with rounded top corners, its bottom square on what it stands on. */
function roundedTop(x: number, y: number, width: number, height: number): string {
  const r = Math.min(RADIUS, width / 2, height);
  return `M${String(round(x))} ${String(round(y + height))}v${String(round(r - height))}a${String(r)} ${String(r)} 0 0 1 ${String(round(r))} ${String(round(-r))}h${String(round(width - 2 * r))}a${String(r)} ${String(r)} 0 0 1 ${String(round(r))} ${String(round(r))}v${String(round(height - r))}z`;
}

/**
 * The months as stacked bars, drawn in SVG to the width of the card: the share of the person shown at the bottom, the rest of the group above it,
 * lines of a round scale, the amount of the highest month in whole euros. Hidden from screen readers, which read the table of the block.
 */
function MonthlyChart({ months, today }: { readonly months: readonly MonthFigures[]; readonly today: string }) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const step = (width - AXIS) / Math.min(months.length, MONTHS_IN_VIEW);
  const drawn = AXIS + step * months.length;
  const bar = Math.min(BAR, step * 0.62);
  const peak = months.reduce((highest, month) => Math.max(highest, month.total), 0);
  const height = (cents: number) => (peak === 0 ? 0 : ((BASE - PEAK) * cents) / peak);
  const labels = monthLabels(
    months.map((month) => month.month),
    today,
  );
  const highest = months.findIndex((month) => month.total === peak);
  useLayoutEffect(() => {
    // Beyond the months in view, the latest ones show first.
    box.current?.scrollTo({ left: box.current.scrollWidth });
  }, [months.length]);
  const peakCenter = AXIS + step * (highest + 0.5);
  const peakAnchor = peakCenter + 25 > drawn ? 'end' : peakCenter - 25 < AXIS ? 'start' : 'middle';
  return (
    <div ref={box} className={styles.chart}>
      <svg width={round(drawn)} height={HEIGHT} viewBox={`0 0 ${String(round(drawn))} ${String(HEIGHT)}`} aria-hidden="true">
        {chartTicks(peak).map((tick) => {
          const y = round(BASE - height(tick));
          return (
            <g key={tick}>
              <line className={styles.grid} x1={AXIS} x2={round(drawn)} y1={y} y2={y} />
              <text className={styles.axis} x={AXIS - 6} y={y + 4} textAnchor="end">
                {formatWholeEuros(tick, 'bare')}
              </text>
            </g>
          );
        })}
        {months.map((month, index) => {
          const x = AXIS + step * index + (step - bar) / 2;
          const share = month.share === 0 ? 0 : Math.max(height(month.share), 1);
          const rest = month.total === month.share ? 0 : Math.max(height(month.total - month.share) - (share > 0 ? GAP : 0), 1);
          const label = labels[index];
          return (
            <g key={month.month}>
              {share === 0 ? null : rest === 0 ? (
                <path className={styles.share} d={roundedTop(x, BASE - share, bar, share)} />
              ) : (
                <rect className={styles.share} x={round(x)} y={round(BASE - share)} width={round(bar)} height={round(share)} />
              )}
              {rest === 0 ? null : <path className={styles.rest} d={roundedTop(x, BASE - share - (share > 0 ? GAP : 0) - rest, bar, rest)} />}
              <text className={styles.axis} x={round(x + bar / 2)} y={181} textAnchor="middle">
                {label?.text}
              </text>
              {label?.year === undefined ? null : (
                <text className={`${styles.axis ?? ''} ${styles.year ?? ''}`} x={round(x + bar / 2)} y={194} textAnchor="middle">
                  {label.year}
                </text>
              )}
            </g>
          );
        })}
        {peak === 0 ? null : (
          <text
            className={styles.peak}
            x={round(peakAnchor === 'end' ? drawn : peakAnchor === 'start' ? AXIS : peakCenter)}
            y={round(PEAK - 5)}
            textAnchor={peakAnchor}
          >
            {formatWholeEuros(peak)}
          </text>
        )}
      </svg>
    </div>
  );
}

/** Width of an element, followed as it changes; `FALLBACK_WIDTH` until measured, and where nothing is laid out. */
function useWidth(element: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const current = element.current;
    if (current === null) {
      return;
    }
    const measure = () => {
      if (current.clientWidth > 0) {
        setWidth(current.clientWidth);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(current);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return width;
}

interface StatsPersonProps {
  readonly view: GroupView;
  readonly person: MemberId;
  readonly onChoose: (member: MemberId) => void;
}

/** The person whose statistics show, in the band: a touch opens the grid of the group's members, in the order of the forms, a touch on one chooses. */
export function StatsPerson({ view, person, onChoose }: StatsPersonProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const members = useMemo(() => selectionOrder(view.members, view.me, view.operations), [view.members, view.me, view.operations]);
  return (
    <>
      <button
        className={styles.person}
        type="button"
        aria-haspopup="dialog"
        aria-label={m.stats_person({ name: shortName(view, person, 'object') })}
        onClick={() => {
          dialog.current?.showModal();
        }}
      >
        <Avatar member={memberOf(view, person)} view={view} />
        {shortName(view, person)}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <dialog ref={dialog} className={styles.sheet} aria-labelledby={titleId} {...backdrop}>
        <div className={styles.sheetContent}>
          <span className={styles.handle} aria-hidden="true" />
          <h2 id={titleId} className={styles.sheetTitle}>
            {m.stats_person_title()}
          </h2>
          <MemberGrid
            view={view}
            members={members}
            checked={[person]}
            shortName={(id) => shortName(view, id)}
            onToggle={(member) => {
              onChoose(member);
              dialog.current?.close();
            }}
          />
        </div>
      </dialog>
    </>
  );
}
