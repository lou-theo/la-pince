import { balanceHistory, type MemberId, type TagTypeId } from '@la-pince/core';
import { type ReactNode, useCallback, useId, useLayoutEffect, useMemo, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import type { CurveSlots } from '../model/balanceCurves.ts';
import { balanceAxis, showsBalancesNote } from '../model/balanceDays.ts';
import { DEFAULT_PERIOD, fullDay, monthDay, monthName } from '../model/dates.ts';
import { spendingFigures } from '../model/figures.ts';
import { filterOperations, isActive, type ListFilter, withoutDeleted } from '../model/listFilter.ts';
import { selectionOrder } from '../model/members.ts';
import { formatCents, formatWholeEuros } from '../model/money.ts';
import {
  blockFigures,
  chartShare,
  chartTicks,
  type MonthFigures,
  monthLabels,
  monthlySpending,
  sharePercent,
  type StatsSpan,
  statsSpan,
  tagSpending,
} from '../model/stats.ts';
import { linkCount, linkFilter, type LinkKinds, type LinkTarget } from '../model/statsLinks.ts';
import { Avatar } from './Avatar.tsx';
import { BalanceCurves } from './BalanceCurves.tsx';
import { BalanceWeeks } from './BalanceWeeks.tsx';
import { FALLBACK_WIDTH, round, YEAR_HALF, YEAR_SPACE } from './chartGeometry.ts';
import { ChartTouchProvider, keepTouch, StatsLink, type StatsLinkTarget, touchGroup, useChartTouch, useStatsLink } from './chartTouch.tsx';
import layout from './Layout.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import styles from './Statistics.module.css';
import { ExpenseSizes, PaidAndShares, Partners } from './StatsBlocks.tsx';
import { StatsCard, StatsTable } from './StatsCard.tsx';
import { TagRing } from './StatsTags.tsx';
import { useBackdropClose } from './useBackdropClose.ts';
import { useToday } from './useToday.ts';
import { useWidth } from './useWidth.ts';
import { type GroupView, memberOf, shortName } from './view.ts';

interface StatisticsProps {
  readonly view: GroupView;
  /** The filters of the list, mine whoever is shown (docs/decisions/statistiques.md). */
  readonly filter: ListFilter;
  /** Whose share and payments the figures show: me, or a member of the group. */
  readonly person: MemberId;
  /** The type the block « Par étiquette » was set to, and the change of it. */
  readonly tagType: TagTypeId | undefined;
  readonly onTagType: (type: TagTypeId) => void;
  /** Takes « À compléter » out of the filters, the others staying. */
  readonly onWithoutToComplete: () => void;
  /** Sets the filter of a link to the operations of an element touched, before the list opens. */
  readonly onLink: (filter: ListFilter) => void;
  /** The members added to the curves of the balances, and the change of them. */
  readonly curves: CurveSlots;
  readonly onCurves: (curves: CurveSlots) => void;
}

/**
 * The statistics tab: what the group spent over the operations my filters keep and the share of `person`, in key figures and month by month; the
 * balance of `person` day by day, over the period alone; who paid for what share, who `person` shares the most with, the sizes of the expenses and
 * their tags.
 */
export function Statistics({
  view,
  filter: listFilter,
  person,
  tagType,
  onTagType,
  onWithoutToComplete,
  onLink,
  curves,
  onCurves,
}: StatisticsProps): ReactNode {
  const today = useToday();
  // Deleted operations never count, whatever the list shows (decision `docs/decisions/detail-et-historique.md`, point 10).
  const filter = useMemo(() => withoutDeleted(listFilter), [listFilter]);
  const kept = useMemo(() => filterOperations(view.operations, filter, view.me, today), [view.operations, filter, view.me, today]);
  const figures = useMemo(() => spendingFigures(kept, person), [kept, person]);
  const span = useMemo(() => statsSpan(kept, filter.period, today), [kept, filter.period, today]);
  const months = useMemo(() => (span === undefined ? [] : monthlySpending(kept, person, span)), [kept, person, span]);
  const blocks = useMemo(
    () =>
      blockFigures(
        kept,
        person,
        view.members.map((member) => member.id),
      ),
    [kept, person, view.members],
  );
  // The list filter itself, deletions included: a link keeps how the list shows them.
  const link = useCallback(
    (target: LinkTarget, kinds?: LinkKinds) => {
      const opened = linkFilter(listFilter, target, today, kinds);
      return { filter: opened, count: linkCount(view.operations, opened, view.me, today, kinds) };
    },
    [listFilter, today, view.operations, view.me],
  );
  const tagBlocks = useMemo(
    () => view.tagTypes.map((type) => ({ type, spending: tagSpending(kept, type.id, view.tags) })),
    [kept, view.tagTypes, view.tags],
  );
  // The balances count every operation, whatever the filters but the period, which only chooses the days shown.
  const history = useMemo(() => balanceHistory(view.operations), [view.operations]);
  const axis = useMemo(() => balanceAxis(filter.period, today, history), [filter.period, today, history]);
  if (filter.toComplete) {
    return (
      <>
        <p className={layout.muted}>{m.stats_to_complete()}</p>
        <button className={layout.link} type="button" onClick={onWithoutToComplete}>
          {m.stats_without_to_complete()}
        </button>
      </>
    );
  }
  const balances =
    axis === undefined ? null : (
      <>
        <BalanceCurves
          view={view}
          history={history}
          axis={axis}
          person={person}
          today={today}
          note={showsBalancesNote(filter)}
          curves={curves}
          onCurves={onCurves}
        />
        <BalanceWeeks
          view={view}
          history={history}
          axis={axis}
          period={filter.period}
          person={person}
          today={today}
          note={showsBalancesNote(filter)}
        />
      </>
    );
  if (span === undefined) {
    // The cards of the balances stay under the message: the filters that keep no expense do not change them.
    return (
      <ChartTouchProvider filter={listFilter} person={person} link={link} follow={onLink}>
        <div className={styles.blocks}>
          <p className={layout.muted}>{emptyText(view.operations.length === 0, isActive(filter), kept.length === 0)}</p>
          {balances}
        </div>
      </ChartTouchProvider>
    );
  }
  const isMe = person === view.me;
  const name = memberOf(view, person).name;
  const percent = sharePercent(figures.share, figures.total);
  const shareLegend = isMe ? m.stats_legend_share_mine() : m.stats_legend_share_other({ name });
  return (
    <ChartTouchProvider filter={listFilter} person={person} link={link} follow={onLink}>
      <div className={styles.blocks}>
        <StatsCard label={m.stats_key_figures()}>
          <dl className={styles.total}>
            <dt className={styles.label}>{m.stats_spent()}</dt>
            <dd className={styles.big}>{formatCents(figures.total)}</dd>
            <dd className={styles.note}>{spanText(figures.count, filter.period.kind === DEFAULT_PERIOD.kind ? 'last12' : span)}</dd>
          </dl>
          <dl className={styles.pair}>
            <div className={styles.keyFigure}>
              <KeyLabel text={isMe ? m.stats_share_mine() : m.stats_share_other()} link={link({ kind: 'involved', members: [person] })} />
              <dd className={styles.figure}>{formatCents(figures.share)}</dd>
              <dd className={styles.note}>
                {percent === 'under1' ? m.stats_share_under_one() : m.stats_share_percent({ percent: String(percent) })}
              </dd>
            </div>
            <div className={styles.keyFigure}>
              <KeyLabel text={isMe ? m.stats_paid_mine() : m.stats_paid_other({ name })} link={link({ kind: 'payer', member: person })} />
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
          <MonthlyChart months={months} today={today} isMe={isMe} />
          <StatsTable
            caption={m.stats_months_title()}
            head={[m.stats_month(), m.stats_spent(), shareLegend]}
            rows={months.map((month) => ({
              key: month.month,
              cells: [monthName(month.month, 'withYear'), formatCents(month.total), formatCents(month.share)],
            }))}
          />
        </StatsCard>
        {balances}
        <PaidAndShares view={view} person={person} figures={blocks} />
        <Partners view={view} person={person} figures={blocks} />
        <ExpenseSizes figures={blocks} />
        <TagRing blocks={tagBlocks} chosen={tagType} onChoose={onTagType} />
      </div>
    </ChartTouchProvider>
  );
}

/**
 * The label of a key figure, which opens the list on the expenses it adds up (`link`): the whole figure answers a touch, a chevron at its end;
 * a plain label for no expense.
 */
function KeyLabel({ text, link }: { readonly text: string; readonly link: StatsLinkTarget }) {
  return <dt className={styles.label}>{link.count === 0 ? text : <StatsLink className={styles.keyLink} link={link} text={() => text} />}</dt>;
}

/** Why no statistics show: no operation at all, no expense within « 12 mois » without a filter, none within the filters, or no expense among them. */
function emptyText(noOperation: boolean, filtered: boolean, noneKept: boolean): string {
  if (noOperation) {
    return m.operations_empty();
  }
  if (!filtered) {
    return m.stats_empty_last12();
  }
  return noneKept ? m.filters_empty() : m.stats_only_reimbursements();
}

/** The number of expenses and the days they cover: « sur les 12 derniers mois » under the period the list starts from, otherwise « 250 dépenses depuis le 25 novembre 2025 », « 119 dépenses du 1 septembre au 29 novembre 2026 »: the year once, on the last day. */
function spanText(count: number, span: StatsSpan | 'last12'): string {
  if (span === 'last12') {
    return count === 1 ? m.stats_count_last12_one() : m.stats_count_last12({ count: String(count) });
  }
  const { from, to } = span;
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
// Lines of the months' names and of their years, under the base line.
const MONTH_Y = 181;
const YEAR_Y = 194;
// Half the width of the peak's amount: closer to an end of the chart, it lines up on that end.
const PEAK_HALF_LABEL = 25;
// Months shown on the width of the card; more scroll sideways, the last month in view.
const MONTHS_IN_VIEW = 24;

// Space between a bar touched and its frame, less where the bars stand closer, so that the frame and its stroke stay within its month.
const FRAME = 4;
// Width of the frame's line, as `.frame` draws it.
const FRAME_STROKE = 1.5;

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);

/** A bar with rounded top corners, its bottom square on what it stands on. */
function roundedTop(x: number, y: number, width: number, height: number): string {
  const r = Math.min(RADIUS, width / 2, height);
  return `M${String(round(x))} ${String(round(y + height))}v${String(round(r - height))}a${String(r)} ${String(r)} 0 0 1 ${String(round(r))} ${String(round(-r))}h${String(round(width - 2 * r))}a${String(r)} ${String(r)} 0 0 1 ${String(round(r))} ${String(round(r))}v${String(round(height - r))}z`;
}

/**
 * The months as stacked bars, drawn in SVG to the width of the card: the share of the person shown at the bottom, the rest of the group above it,
 * lines of a round scale, the amount of the highest month in whole euros. Hidden from screen readers, which read the table of the block; a
 * transparent button over each month touches it, which frames it and dims the others, its figures to the cent in a reading line above the chart
 * with the link to its expenses, in place of the highest amount.
 */
function MonthlyChart({ months, today, isMe }: { readonly months: readonly MonthFigures[]; readonly today: string; readonly isMe: boolean }) {
  const { touched, buttonProps } = useChartTouch(
    'months',
    months.map((month) => month.month),
    'horizontal',
  );
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box, FALLBACK_WIDTH);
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
  const frame = Math.max(1, Math.min(FRAME, (step - bar) / 2 - FRAME_STROKE / 2));
  useLayoutEffect(() => {
    // Beyond the months in view, the latest ones show first, again once the card is measured: the chart then widens.
    box.current?.scrollTo({ left: box.current.scrollWidth });
  }, [months.length, width]);
  const peakCenter = AXIS + step * (highest + 0.5);
  const peakAnchor = peakCenter + PEAK_HALF_LABEL > drawn ? 'end' : peakCenter - PEAK_HALF_LABEL < AXIS ? 'start' : 'middle';
  return (
    <>
      <MonthReading month={months.find((month) => month.month === touched)} isMe={isMe} />
      <div ref={box} className={styles.chart}>
        <div className={styles.plot} style={{ width: round(drawn) }} {...touchGroup('months')}>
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
              const mine = chartShare(month);
              const share = mine === 0 ? 0 : Math.max(height(mine), 1);
              const rest = month.total === mine ? 0 : Math.max(height(month.total - mine) - (share > 0 ? GAP : 0), 1);
              const label = labels[index];
              const on = month.month === touched;
              const top = BASE - share - (share > 0 && rest > 0 ? GAP : 0) - rest;
              return (
                <g key={month.month}>
                  <g className={touched !== undefined && !on ? styles.dim : undefined}>
                    {share === 0 ? null : rest === 0 ? (
                      <path className={styles.share} d={roundedTop(x, BASE - share, bar, share)} />
                    ) : (
                      <rect className={styles.share} x={round(x)} y={round(BASE - share)} width={round(bar)} height={round(share)} />
                    )}
                    {rest === 0 ? null : <path className={styles.rest} d={roundedTop(x, top, bar, rest)} />}
                  </g>
                  {on ? (
                    <rect
                      className={styles.frame}
                      x={round(x - frame)}
                      y={round(top - frame)}
                      width={round(bar + 2 * frame)}
                      height={round(BASE - top + 2 * frame)}
                      rx={RADIUS + 2}
                    />
                  ) : null}
                  <text className={`${styles.axis ?? ''} ${on ? (styles.axisOn ?? '') : ''}`} x={round(x + bar / 2)} y={MONTH_Y} textAnchor="middle">
                    {label?.text}
                  </text>
                  {label?.year === undefined ? null : labels[index + 1]?.year !== undefined ? (
                    // Before the year of a January: centered when there is room, otherwise moved left, over what is before it, off that year.
                    <text
                      className={`${styles.axis ?? ''} ${styles.year ?? ''}`}
                      x={round(x + bar / 2 + Math.min(YEAR_HALF, step - YEAR_HALF - YEAR_SPACE))}
                      y={YEAR_Y}
                      textAnchor="end"
                    >
                      {label.year}
                    </text>
                  ) : (
                    <text className={`${styles.axis ?? ''} ${styles.year ?? ''}`} x={round(x + bar / 2)} y={YEAR_Y} textAnchor="middle">
                      {label.year}
                    </text>
                  )}
                </g>
              );
            })}
            {peak === 0 || touched !== undefined ? null : (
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
          {months.map((month, index) => (
            <button
              key={month.month}
              className={styles.column}
              style={{ left: round(AXIS + step * index), width: round(step) }}
              aria-label={monthName(month.month, 'withYear')}
              {...buttonProps(month.month)}
            />
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * The figures of the month touched, to the cent, over the chart: its name, the total of the group and the share of the person shown, or « aucune
 * dépense », and the link to its expenses; said by screen readers as it changes. The name of a month the period cuts stays whole, the filter of
 * the list opened saying its days.
 */
function MonthReading({ month, isMe }: { readonly month: MonthFigures | undefined; readonly isMe: boolean }) {
  const link = useStatsLink();
  const opened = month === undefined ? undefined : link({ kind: 'month', month: month.month });
  return (
    <div className={styles.reading} aria-live="polite" {...keepTouch}>
      {month === undefined || opened === undefined ? null : (
        <>
          <span>
            <b>{capitalized(monthName(month.month, 'withYear'))}</b>
            {' · '}
            {opened.count === 0
              ? m.stats_month_reading_none()
              : (isMe ? m.stats_month_reading_mine : m.stats_month_reading_other)({
                  total: formatCents(month.total),
                  share: formatCents(month.share),
                })}
          </span>
          <StatsLink link={opened} text={(count) => (count === 1 ? m.stats_month_link_one() : m.stats_month_link({ count: String(count) }))} />
        </>
      )}
    </div>
  );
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
        <span className={styles.personName}>{shortName(view, person)}</span>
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
