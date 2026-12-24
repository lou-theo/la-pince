import type { Balance, BalanceStep, MemberId } from '@la-pince/core';
import { type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, useId, useMemo, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { ADDED_CURVES, addedMembers, type CurveSlots, dayAt, toggleCurve } from '../model/balanceCurves.ts';
import { type BalanceAxis, curveDays, type CurveMark, curveMarks, shownBalances } from '../model/balanceDays.ts';
import { balanceWords, signedBalance } from '../model/balances.ts';
import { addDays, daysBetween, fullDay } from '../model/dates.ts';
import { selectionOrder } from '../model/members.ts';
import { formatWholeEuros } from '../model/money.ts';
import { signedTicks } from '../model/stats.ts';
import { Avatar } from './Avatar.tsx';
import { BalanceAmount } from './BalanceAmount.tsx';
import styles from './BalanceCurves.module.css';
import { FALLBACK_WIDTH, round, YEAR_HALF, YEAR_SPACE } from './chartGeometry.ts';
import { keepTouch, StatsLink, type StatsLinkTarget, useChartSelection, useStatsLink } from './chartTouch.tsx';
import layout from './Layout.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import chart from './Statistics.module.css';
import { StatsCard, StatsTable } from './StatsCard.tsx';
import { useBackdropClose } from './useBackdropClose.ts';
import { useWidth } from './useWidth.ts';
import { type GroupView, isMember, memberOf, shortName } from './view.ts';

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
  /** The members added beside the person shown, at the place of their color, and the change of them. */
  readonly curves: CurveSlots;
  readonly onCurves: (curves: CurveSlots) => void;
}

/** A curve drawn: whose balance, and the place of its color among the curves added; none for the person shown, in the color of the text. */
interface Curve {
  readonly member: MemberId;
  readonly color: number | undefined;
}

/** The balances of a day where the curves turn. */
interface CurveDay {
  readonly day: string;
  readonly balances: ReadonlyMap<MemberId, Balance>;
}

/**
 * The card « Les soldes dans le temps »: the balance of the person shown day by day over the days of the period, each day counting every operation
 * since the group began, and up to four other members added beside it, each in a color of their own. The lines under the chart say the balances of
 * the day touched on the curves, whose link to every operation of that day is over it, or those of the last day, today's with the operations dated
 * ahead, as on the screen of the balances.
 */
export function BalanceCurves({ view, history, axis, person, today, note, curves, onCurves }: BalanceCurvesProps): ReactNode {
  // A member who left the group, or who became the person shown, has no curve added: their color is free.
  const added = useMemo(
    () => curves.map((member) => (member !== undefined && member !== person && isMember(view, member) ? member : undefined)),
    [curves, person, view],
  );
  const shown: Curve[] = [
    { member: person, color: undefined },
    ...added.flatMap((member, color) => (member === undefined ? [] : [{ member, color }])),
  ];
  const days = useMemo(() => curveDays(history, axis).map((day) => ({ day, balances: shownBalances(history, day, today) })), [history, axis, today]);
  const { touched: held, touch } = useChartSelection('balances');
  const touched = held !== undefined && held >= axis.from && held <= axis.to ? held : undefined;
  const balances = shownBalances(history, touched ?? axis.to, today);
  const link = useStatsLink();
  const addButton = useRef<HTMLButtonElement>(null);
  const toggle = (member: MemberId) => {
    onCurves(toggleCurve(added, member));
  };
  return (
    <StatsCard title={m.stats_curves_title()} note={note ? m.stats_balances_note() : undefined}>
      <div aria-live="polite">
        {touched === undefined ? (
          <p className={styles.reading}>{axis.to < today ? m.stats_curves_on({ day: fullDay(axis.to) }) : m.stats_curves_today()}</p>
        ) : (
          <TouchedReading day={touched} link={link({ kind: 'days', from: touched, to: touched }, 'all')} />
        )}
      </div>
      <CurveChart
        axis={axis}
        days={days}
        curves={shown}
        touched={touched === undefined ? undefined : { day: touched, balances }}
        today={today}
        onTouch={touch}
      />
      <ul className={styles.lines} aria-live="polite">
        {shown.map((curve) => (
          <Line
            key={curve.member}
            view={view}
            curve={curve}
            balance={balances.get(curve.member) ?? 0}
            onRemove={
              curve.color === undefined
                ? undefined
                : () => {
                    toggle(curve.member);
                    // The cross goes with its line: the focus stays in the card.
                    addButton.current?.focus({ preventScroll: true });
                  }
            }
          />
        ))}
      </ul>
      <AddCurves button={addButton} view={view} person={person} added={added} onToggle={toggle} />
      <StatsTable
        caption={m.stats_curves_title()}
        head={[m.stats_curves_day(), ...shown.map((curve) => shortName(view, curve.member))]}
        rows={days.map(({ day, balances: on }) => ({
          key: day,
          cells: [fullDay(day), ...shown.map((curve) => signedBalance(on.get(curve.member) ?? 0))],
        }))}
      />
    </StatsCard>
  );
}

/** The class of the color of a curve and its line: the text's for the person shown, otherwise that of its place among the curves added. */
const colorClass = (color: number | undefined) => (color === undefined ? styles.person : styles[`added${String(color + 1)}`]) ?? '';

/** The day touched, in bold, and the link to every operation of that day, which the balances count whatever the filters. */
function TouchedReading({ day, link }: { readonly day: string; readonly link: StatsLinkTarget }) {
  const text = fullDay(day);
  const [before = '', after = ''] = m.stats_curves_touched({ day: text }).split(text);
  return (
    <p className={styles.touchedReading} {...keepTouch}>
      <span>
        {before}
        <b>{text}</b>
        {after}
      </span>
      <StatsLink className={styles.dayLink} link={link} text={() => m.stats_curves_link()} />
    </p>
  );
}

/**
 * A member's balance on the day read: the color of their curve, their face, their name and the amount, then for a curve added the cross that takes
 * it away; the rest of the line does not react to a touch.
 */
function Line({
  view,
  curve,
  balance,
  onRemove,
}: {
  readonly view: GroupView;
  readonly curve: Curve;
  readonly balance: Balance;
  /** None for the person shown, whose curve stays. */
  readonly onRemove: (() => void) | undefined;
}) {
  const name = shortName(view, curve.member);
  return (
    <li className={`${styles.line ?? ''} ${colorClass(curve.color)}`}>
      <Avatar member={memberOf(view, curve.member)} view={view} />
      <span className={styles.name} aria-hidden="true">
        {name}
      </span>
      <span aria-hidden="true">
        <BalanceAmount balance={balance} />
      </span>
      <span className={layout.visuallyHidden}>{balanceWords(name, balance)}</span>
      {onRemove === undefined ? null : (
        // Within the touch of the charts: the day read stays when a curve goes.
        <button className={styles.remove} type="button" aria-label={m.stats_curves_remove({ name })} onClick={onRemove} {...keepTouch}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}
    </li>
  );
}

/**
 * « Ajouter »: a sheet of the group's members but the person shown, in the order of the forms, those added ticked; a touch adds a member or takes
 * them away, the others unavailable once four are added.
 */
function AddCurves({
  button,
  view,
  person,
  added,
  onToggle,
}: {
  readonly button: RefObject<HTMLButtonElement | null>;
  readonly view: GroupView;
  readonly person: MemberId;
  readonly added: CurveSlots;
  readonly onToggle: (member: MemberId) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const members = useMemo(
    () => selectionOrder(view.members, view.me, view.operations).filter((member) => member.id !== person),
    [view.members, view.me, view.operations, person],
  );
  const checked = addedMembers(added);
  const full = checked.length >= ADDED_CURVES;
  return (
    <>
      <button
        ref={button}
        className={styles.add}
        type="button"
        aria-haspopup="dialog"
        aria-label={m.stats_curves_add_label()}
        onClick={() => {
          dialog.current?.showModal();
        }}
      >
        {m.stats_curves_add()}
      </button>
      <dialog ref={dialog} className={chart.sheet} aria-labelledby={titleId} {...backdrop}>
        <div className={chart.sheetContent}>
          <span className={chart.handle} aria-hidden="true" />
          <div className={styles.sheetHead}>
            <h2 id={titleId} className={chart.sheetTitle}>
              {m.stats_curves_add_title()}
            </h2>
            <button
              className={styles.done}
              type="button"
              onClick={() => {
                dialog.current?.close();
              }}
            >
              {m.stats_curves_add_done()}
            </button>
          </div>
          {full ? <p className={styles.max}>{m.stats_curves_add_max()}</p> : null}
          <MemberGrid
            view={view}
            members={members}
            checked={checked}
            disabled={full ? members.map((member) => member.id).filter((id) => !checked.includes(id)) : []}
            shortName={(id) => shortName(view, id)}
            onToggle={onToggle}
          />
        </div>
      </dialog>
    </>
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
 * The balances as curves in steps, drawn in SVG to the width of the card, whatever the number of days: each changes on the day of an operation and
 * holds until the next; a scale in whole euros with zero marked, fitted to every curve shown; a dot on the last day. Hidden from screen readers,
 * which read the table of the card. A touch or a slide over the curves chooses the day under the finger, which a dotted line and a dot on each curve
 * mark; the arrows move it by a day, as a slider.
 */
function CurveChart({
  axis,
  days,
  curves,
  touched,
  today,
  onTouch,
}: {
  readonly axis: BalanceAxis;
  readonly days: readonly CurveDay[];
  readonly curves: readonly Curve[];
  readonly touched: CurveDay | undefined;
  readonly today: string;
  readonly onTouch: (day: string | undefined) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box, FALLBACK_WIDTH);
  const right = width - END;
  const span = daysBetween(axis.from, axis.to);
  // A single day stands on the right end, where today is.
  const x = (at: number) => (span === 0 ? right : AXIS + ((right - AXIS) * at) / span);
  const balance = (on: CurveDay, member: MemberId) => on.balances.get(member) ?? 0;
  const values = days.flatMap((on) => curves.map((curve) => balance(on, curve.member)));
  const ticks = signedTicks(Math.min(...values), Math.max(...values));
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 0;
  const y = (cents: number) => BOTTOM - ((BOTTOM - TOP) * (cents - low)) / (high - low);
  const marks = curveMarks(axis, today);
  const path = (member: MemberId) =>
    days
      .map((on, index) => {
        const at = round(x(daysBetween(axis.from, on.day)));
        const level = round(y(balance(on, member)));
        return index === 0 ? `M${String(at)} ${String(level)}` : `H${String(at)}V${String(level)}`;
      })
      .join('');
  const last = days.at(-1);
  // The person shown drawn last, over the curves added.
  const drawn = [...curves].reverse();
  const read = touched?.day ?? axis.to;
  // The day touched before a press, given back when the press turns into a scroll of the page.
  const before = useRef<string | undefined>(undefined);
  const choose = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width: wide } = event.currentTarget.getBoundingClientRect();
    onTouch(dayAt(axis, wide > 0 ? (event.clientX - left) / wide : 1));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    const next = step === undefined ? { Home: axis.from, End: axis.to }[event.key] : addDays(read, step);
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    onTouch(next < axis.from ? axis.from : next > axis.to ? axis.to : next);
  };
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
        {drawn.map((curve) => (
          <g key={curve.member} className={colorClass(curve.color)}>
            <path className={styles.curve} d={path(curve.member)} />
            {last === undefined ? null : <circle className={styles.dot} cx={round(x(span))} cy={round(y(balance(last, curve.member)))} r={3.5} />}
          </g>
        ))}
        {touched === undefined ? null : (
          <g>
            <line
              className={styles.cursor}
              x1={round(x(daysBetween(axis.from, touched.day)))}
              x2={round(x(daysBetween(axis.from, touched.day)))}
              y1={TOP}
              y2={BOTTOM}
            />
            {drawn.map((curve) => (
              <circle
                key={curve.member}
                className={`${styles.touchedDot ?? ''} ${colorClass(curve.color)}`}
                cx={round(x(daysBetween(axis.from, touched.day)))}
                cy={round(y(balance(touched, curve.member)))}
                r={4.5}
              />
            ))}
          </g>
        )}
      </svg>
      <div
        className={styles.slide}
        style={{ left: AXIS, width: round(right - AXIS) }}
        role="slider"
        tabIndex={0}
        aria-label={m.stats_curves_slider()}
        aria-valuemin={0}
        aria-valuemax={span}
        aria-valuenow={daysBetween(axis.from, read)}
        aria-valuetext={fullDay(read)}
        {...keepTouch}
        onPointerDown={(event) => {
          // A finger, a pen or the main button: another button of a mouse chooses nothing.
          if (event.button === 0) {
            before.current = touched?.day;
            // A mouse released past the edge still clicks here, which lets nothing go.
            event.currentTarget.setPointerCapture(event.pointerId);
            choose(event);
          }
        }}
        onPointerCancel={() => {
          onTouch(before.current);
        }}
        onPointerMove={(event) => {
          // A finger or a button pressed: a mouse passing over chooses nothing.
          if (event.buttons !== 0) {
            choose(event);
          }
        }}
        onKeyDown={onKeyDown}
      />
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
