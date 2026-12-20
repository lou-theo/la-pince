import type { BalanceStep, MemberId } from '@la-pince/core';
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { type BalanceAxis, shownBalances } from '../model/balanceDays.ts';
import { balanceWords, signedBalance } from '../model/balances.ts';
import { type BalanceWeek, balanceWeeks, heatLevel, weekRows } from '../model/balanceWeeks.ts';
import { addDays, compactDay, fullDay, monthDay, monthName, type Period } from '../model/dates.ts';
import { filterOperations, NO_FILTER } from '../model/listFilter.ts';
import { BalanceAmount } from './BalanceAmount.tsx';
import styles from './BalanceWeeks.module.css';
import { FALLBACK_WIDTH, round } from './chartGeometry.ts';
import { keepTouch, StatsLink, useChartSelection, useStatsLink } from './chartTouch.tsx';
import layout from './Layout.module.css';
import { More } from './StatsBlocks.tsx';
import { StatsCard, StatsTable } from './StatsCard.tsx';
import { useWidth } from './useWidth.ts';
import { type GroupView, shortName } from './view.ts';

interface BalanceWeeksProps {
  readonly view: GroupView;
  /** The history of the operations that count, computed once for the cards of the balances. */
  readonly history: readonly BalanceStep[];
  /** The days shown, from the period alone: the other filters change no balance. */
  readonly axis: BalanceAxis;
  /** The period chosen, over which the rows are ordered. */
  readonly period: Period;
  readonly person: MemberId;
  readonly today: string;
  /** Whether a filter other than the period is set, which the card then says it ignores. */
  readonly note: boolean;
}

// Rows shown before « Voir les N membres »: the person shown and four others.
const ROWS = 5;
// Weeks shown on the width of the card; more scroll sideways, the latest in view.
const WEEKS_IN_VIEW = 53;
// The widest a week may be, its gap included, so that a few weeks do not make blocks.
const MAX_STEP = 13;
// Width of the cursor's knob, as `.cursor` draws it.
const KNOB = 18;
// The box of the weeks on a phone of 390 px, until it is measured: the card less the names and the amounts.
const FALLBACK_WEEKS = FALLBACK_WIDTH - 64 - 74;

/**
 * The card « Les soldes, semaine par semaine »: a row a member, a cell a week (Monday to Sunday) colored by the balance at the end of its Sunday,
 * or of today for the week under way, with the operations dated ahead; a cursor on a week, the latest by default, whose balances end each row.
 * Sliding the cursor or touching a column touches that week, the link to its operations beside its date.
 */
export function BalanceWeeks({ view, history, axis, period, person, today, note }: BalanceWeeksProps): ReactNode {
  const weeks = useMemo(() => balanceWeeks(axis, today), [axis, today]);
  const balances = useMemo(() => weeks.map((week) => shownBalances(history, week.to, today)), [weeks, history, today]);
  const rows = useMemo(() => {
    // The members of the screen of the balances: the group's, then those an operation names who are not in its list.
    const known = new Set(view.members.map((member) => member.id));
    const members = [...known, ...view.balances.map((line) => line.member.id).filter((id) => !known.has(id))];
    return weekRows(filterOperations(view.operations, { ...NO_FILTER, period }, view.me, today), members, person);
  }, [view.members, view.balances, view.operations, view.me, period, today, person]);
  const [open, setOpen] = useState(false);
  const { touched, touch } = useChartSelection('weeks');
  const at = weeks.findIndex((week) => week.monday === touched);
  const index = at === -1 ? weeks.length - 1 : at;
  const week = weeks[index];
  const read = balances[index];
  if (week === undefined || read === undefined) {
    return null;
  }
  const shown = open ? rows : rows.slice(0, ROWS);
  const title = m.stats_weeks_title();
  return (
    <StatsCard title={title} note={note ? m.stats_balances_note() : undefined}>
      <div className={styles.map}>
        <div className={styles.names} aria-hidden="true">
          <span className={styles.head} />
          {shown.map((member) => (
            <span key={member} className={`${styles.row ?? ''} ${member === person ? (styles.person ?? '') : ''}`}>
              {shortName(view, member)}
            </span>
          ))}
        </div>
        <WeekGrid
          weeks={weeks}
          index={index}
          touched={at !== -1}
          cells={shown.map((member) => ({ member, levels: balances.map((day) => heatLevel(day.get(member) ?? 0)) }))}
          person={person}
          today={today}
          onTouch={(next) => {
            touch(next === undefined ? undefined : weeks[next]?.monday);
          }}
        />
        <div className={styles.amounts}>
          <span className={styles.head} />
          {shown.map((member) => {
            const balance = read.get(member) ?? 0;
            return (
              <span key={member} className={`${styles.row ?? ''} ${member === person ? (styles.person ?? '') : ''}`}>
                <span aria-hidden="true">
                  <BalanceAmount balance={balance} />
                </span>
                <span className={layout.visuallyHidden}>{balanceWords(shortName(view, member), balance)}</span>
              </span>
            );
          })}
        </div>
      </div>
      <More count={rows.length} limit={ROWS} open={open} onToggle={setOpen} />
      <StatsTable
        caption={title}
        head={[m.stats_weeks_column(), ...rows.map((member) => shortName(view, member))]}
        rows={weeks.map((each, column) => ({
          key: each.monday,
          cells: [weekText(each), ...rows.map((member) => signedBalance(balances[column]?.get(member) ?? 0))],
        }))}
      />
    </StatsCard>
  );
}

/** « Semaine du 22 au 28 juin 2026 », « Semaine du 29 décembre 2025 au 4 janvier 2026 », or « Le 30 novembre 2025 » for a week cut to a day. */
export function weekText({ from, to }: Pick<BalanceWeek, 'from' | 'to'>): string {
  if (from === to) {
    return m.stats_weeks_day({ day: fullDay(to) });
  }
  const first =
    from.slice(0, 4) !== to.slice(0, 4) ? fullDay(from) : from.slice(0, 7) === to.slice(0, 7) ? String(Number(from.slice(8))) : monthDay(from, to);
  return m.stats_weeks_week({ from: first, to: fullDay(to) });
}

/**
 * The cells of the weeks, hidden from screen readers (they read the table of the card and the amounts), with the letter of a month over the week of
 * its first day; the column of the cursor ringed, more so touched; the cursor under them, a range the keyboard and screen readers move too, and the
 * date it reads with, touched, the link to the operations of its week. Beyond 53 weeks, they scroll sideways, the latest in view first.
 */
function WeekGrid({
  weeks,
  index,
  touched,
  cells,
  person,
  today,
  onTouch,
}: {
  readonly weeks: readonly BalanceWeek[];
  readonly index: number;
  readonly touched: boolean;
  readonly cells: readonly { readonly member: MemberId; readonly levels: readonly string[] }[];
  readonly person: MemberId;
  readonly today: string;
  readonly onTouch: (index: number | undefined) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box, FALLBACK_WEEKS);
  const count = weeks.length;
  const step = count > WEEKS_IN_VIEW ? width / WEEKS_IN_VIEW : Math.min(width / count, MAX_STEP);
  const drawn = step * count;
  useLayoutEffect(() => {
    box.current?.scrollTo({ left: box.current.scrollWidth });
  }, [count, width]);
  const columns = { gridTemplateColumns: `repeat(${String(count)}, 1fr)`, width: round(drawn) };
  return (
    <div ref={box} className={styles.weeks}>
      <div
        className={styles.grid}
        aria-hidden="true"
        {...keepTouch}
        onClick={(event) => {
          const left = event.currentTarget.getBoundingClientRect().left;
          const column = Math.min(count - 1, Math.max(0, Math.floor((event.clientX - left) / step)));
          onTouch(touched && column === index ? undefined : column);
        }}
      >
        <div className={`${styles.cells ?? ''} ${styles.head ?? ''}`} style={columns}>
          {weeks.map((week) => {
            const month = monthStarting(week);
            return <span key={week.monday}>{month === undefined ? null : monthName(month, 'letter')}</span>;
          })}
        </div>
        {cells.map(({ member, levels }) => (
          <div key={member} className={`${styles.cells ?? ''} ${styles.row ?? ''} ${member === person ? (styles.person ?? '') : ''}`} style={columns}>
            {levels.map((level, column) => (
              <i
                key={weeks[column]?.monday}
                className={`${styles[level] ?? ''} ${column === index ? ((touched ? styles.touched : styles.cursor) ?? '') : ''}`}
              />
            ))}
          </div>
        ))}
      </div>
      <Cursor weeks={weeks} index={index} touched={touched} step={step} width={Math.max(width, drawn)} today={today} onTouch={onTouch} />
    </div>
  );
}

/** The month (`YYYY-MM`) whose first day falls in the week, from its Monday to its Sunday, whatever days the axis cuts off. */
function monthStarting({ monday }: BalanceWeek): string | undefined {
  const month = addDays(monday, 6).slice(0, 7);
  return `${month}-01` >= monday ? month : undefined;
}

/**
 * The range under the cells, its knob on the center of the week read, and the date of the week under it, kept within the box; touched, the link to
 * every operation of the week beside it, said by screen readers as it changes.
 */
function Cursor({
  weeks,
  index,
  touched,
  step,
  width,
  today,
  onTouch,
}: {
  readonly weeks: readonly BalanceWeek[];
  readonly index: number;
  readonly touched: boolean;
  readonly step: number;
  readonly width: number;
  readonly today: string;
  readonly onTouch: (index: number) => void;
}) {
  const link = useStatsLink();
  const week = weeks[index];
  const label = useRef<HTMLParagraphElement>(null);
  const [labelWidth, setLabelWidth] = useState(0);
  const opened =
    week === undefined || !touched ? undefined : link({ kind: 'balanceDays', from: week.from, ...(week.current ? {} : { to: week.to }) }, 'asSet');
  const count = opened?.count;
  useLayoutEffect(() => {
    setLabelWidth(label.current?.offsetWidth ?? 0);
  }, [index, count]);
  if (week === undefined) {
    return null;
  }
  const center = step * (index + 0.5);
  const left = Math.max(0, Math.min(width - labelWidth, center - labelWidth / 2));
  return (
    <div className={styles.slide} {...keepTouch}>
      <input
        className={styles.knob}
        type="range"
        min={0}
        max={weeks.length - 1}
        step={1}
        value={index}
        aria-label={m.stats_weeks_cursor()}
        aria-valuetext={weekText(week)}
        style={{ width: round(step * (weeks.length - 1) + KNOB), marginLeft: round(step / 2 - KNOB / 2) }}
        onChange={(event) => {
          onTouch(Number(event.currentTarget.value));
        }}
      />
      <div className={styles.date} aria-live="polite">
        <p ref={label} style={{ left: round(left) }}>
          <b>{compactDay(week.to, today)}</b>
          {opened === undefined || opened.count === 0 ? null : (
            <>
              {' · '}
              <StatsLink link={opened} text={() => m.stats_weeks_link()} />
            </>
          )}
        </p>
      </div>
    </div>
  );
}
