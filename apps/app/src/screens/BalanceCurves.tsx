import type { BalanceStep, MemberId } from '@la-pince/core';
import { type ReactNode, useMemo, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { type BalanceAxis, curveDays, type CurveMark, curveMarks, shownBalances } from '../model/balanceDays.ts';
import { balanceWords, signedBalance } from '../model/balances.ts';
import { daysBetween, fullDay } from '../model/dates.ts';
import { formatWholeEuros } from '../model/money.ts';
import { signedTicks } from '../model/stats.ts';
import { Avatar } from './Avatar.tsx';
import { BalanceAmount } from './BalanceAmount.tsx';
import styles from './BalanceCurves.module.css';
import { FALLBACK_WIDTH, round, YEAR_HALF, YEAR_SPACE } from './chartGeometry.ts';
import layout from './Layout.module.css';
import chart from './Statistics.module.css';
import { StatsCard, StatsTable } from './StatsCard.tsx';
import { useWidth } from './useWidth.ts';
import { type GroupView, memberOf, shortName } from './view.ts';

interface BalanceCurvesProps {
  readonly view: GroupView;
  /** The history of the operations that count, computed once for the cards of the balances. */
  readonly history: readonly BalanceStep[];
  /** The days shown, from the period alone: the other filters change no balance. */
  readonly axis: BalanceAxis;
  readonly person: MemberId;
  readonly today: string;
  /** Whether a filter other than the period is set, which the card then says it ignores. */
  readonly note: boolean;
}

/**
 * The card « Les soldes dans le temps »: the balance of the person shown day by day over the days of the period, each day counting every operation
 * since the group began; the balance of the last day in their pill, today's with the operations dated ahead, as on the screen of the balances.
 */
export function BalanceCurves({ view, history, axis, person, today, note }: BalanceCurvesProps): ReactNode {
  const points = useMemo(
    () => curveDays(history, axis).map((day) => ({ day, balance: shownBalances(history, day, today).get(person) ?? 0 })),
    [history, axis, person, today],
  );
  const name = shortName(view, person);
  const balance = shownBalances(history, axis.to, today).get(person) ?? 0;
  return (
    <StatsCard title={m.stats_curves_title()} note={note ? m.stats_balances_note() : undefined}>
      <div aria-live="polite">
        <p className={styles.reading}>{axis.to < today ? m.stats_curves_on({ day: fullDay(axis.to) }) : m.stats_curves_today()}</p>
        <ul className={styles.pills}>
          <li className={styles.pill}>
            <Avatar member={memberOf(view, person)} view={view} />
            <span aria-hidden="true">{name}</span>
            <span aria-hidden="true">
              <BalanceAmount balance={balance} />
            </span>
            <span className={layout.visuallyHidden}>{balanceWords(name, balance)}</span>
          </li>
        </ul>
      </div>
      <CurveChart axis={axis} points={points} today={today} />
      <StatsTable
        caption={m.stats_curves_title()}
        head={[m.stats_curves_day(), name]}
        rows={points.map((point) => ({ key: point.day, cells: [fullDay(point.day), signedBalance(point.balance)] }))}
      />
    </StatsCard>
  );
}

// Geometry of the chart, in pixels: the scale's labels on the left, the curve between its top and bottom lines, the marks of the days under them.
const AXIS = 44;
// Room on the right for the dot of the last day.
const END = 8;
// About half the width of the longest label of a day, « 30 nov. », in its font.
const LABEL_HALF = 19;
const TOP = 10;
const BOTTOM = 164;
const MARK = 4;
const MARK_Y = 180;
const YEAR_Y = 193;
const HEIGHT = 197;

/**
 * The balance as a curve in steps, drawn in SVG to the width of the card, whatever the number of days: it changes on the day of an operation and
 * holds until the next; a scale in whole euros with zero marked, a dot on the last day. Hidden from screen readers, which read the table of the card.
 */
function CurveChart({
  axis,
  points,
  today,
}: {
  readonly axis: BalanceAxis;
  readonly points: readonly { readonly day: string; readonly balance: number }[];
  readonly today: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box, FALLBACK_WIDTH);
  const right = width - END;
  const span = daysBetween(axis.from, axis.to);
  // A single day stands on the right end, where today is.
  const x = (at: number) => (span === 0 ? right : AXIS + ((right - AXIS) * at) / span);
  const balances = points.map((point) => point.balance);
  const ticks = signedTicks(Math.min(...balances), Math.max(...balances));
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 0;
  const y = (cents: number) => BOTTOM - ((BOTTOM - TOP) * (cents - low)) / (high - low);
  const marks = curveMarks(axis, today);
  const path = points
    .map((point, index) => {
      const at = round(x(daysBetween(axis.from, point.day)));
      const level = round(y(point.balance));
      return index === 0 ? `M${String(at)} ${String(level)}` : `H${String(at)}V${String(level)}`;
    })
    .join('');
  const last = points.at(-1);
  return (
    <div ref={box} className={styles.chart}>
      <svg width={round(width)} height={HEIGHT} viewBox={`0 0 ${String(round(width))} ${String(HEIGHT)}`} aria-hidden="true">
        {ticks.map((tick) => {
          const level = round(y(tick));
          return (
            <g key={tick}>
              <line className={tick === 0 ? styles.zero : chart.grid} x1={AXIS} x2={round(right)} y1={level} y2={level} />
              <text className={chart.axis} x={AXIS - 6} y={level + 4} textAnchor="end">
                {formatWholeEuros(tick, 'bare')}
              </text>
            </g>
          );
        })}
        {marks.map((mark, index) => (
          <Mark key={mark.at} mark={mark} next={marks[index + 1]} x={x} width={width} />
        ))}
        <path className={styles.curve} d={path} />
        {last === undefined ? null : (
          <circle className={styles.dot} cx={round(x(daysBetween(axis.from, last.day)))} cy={round(y(last.balance))} r={3.5} />
        )}
      </svg>
    </div>
  );
}

/** A mark of the axis of the days: its line on the bottom of the scale, its label, and its year under it. */
function Mark({
  mark,
  next,
  x,
  width,
}: {
  readonly mark: CurveMark;
  readonly next: CurveMark | undefined;
  readonly x: (at: number) => number;
  readonly width: number;
}) {
  const at = round(x(mark.at));
  const center = round(x(mark.labelAt));
  // A Monday on the last day or so would cross the edge of the card centered: it ends on that edge instead.
  const atEnd = center + LABEL_HALF > width;
  return (
    <g>
      <line className={chart.grid} x1={at} x2={at} y1={BOTTOM} y2={BOTTOM + MARK} />
      <text className={chart.axis} x={atEnd ? width : center} y={MARK_Y} textAnchor={atEnd ? 'end' : 'middle'}>
        {mark.text}
      </text>
      {mark.year === undefined ? null : next?.year !== undefined ? (
        // Before another year: centered when there is room, otherwise moved left, off that year.
        <text
          className={`${chart.axis ?? ''} ${chart.year ?? ''}`}
          x={round(center + Math.min(YEAR_HALF, x(next.labelAt) - center - YEAR_HALF - YEAR_SPACE))}
          y={YEAR_Y}
          textAnchor="end"
        >
          {mark.year}
        </text>
      ) : (
        <text className={`${chart.axis ?? ''} ${chart.year ?? ''}`} x={center} y={YEAR_Y} textAnchor="middle">
          {mark.year}
        </text>
      )}
    </g>
  );
}
