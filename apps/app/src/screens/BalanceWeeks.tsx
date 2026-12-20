import type { BalanceStep, MemberId } from '@la-pince/core';
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { type BalanceAxis, shownBalances } from '../model/balanceDays.ts';
import { balanceWords, signedBalance } from '../model/balances.ts';
import { type BalanceWeek, balanceWeeks, type HeatLevel, heatLevel, weekRows } from '../model/balanceWeeks.ts';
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
// Width of the cursor's knob, as `.knob` draws it.
const KNOB = 18;
// Room of the names on the left of the weeks and of the amounts on their right, padding included: the widths of `.names` and `.amounts`.
const NAMES_ROOM = 70;
const AMOUNTS_ROOM = 80;
// The box of the weeks on a phone of 390 px, until it is measured: the card less the names and the amounts.
const FALLBACK_WEEKS = FALLBACK_WIDTH - NAMES_ROOM - AMOUNTS_ROOM;

/**
 * The card « Les soldes, semaine par semaine »: a row a member, a cell a week (Monday to Sunday) colored by the balance at the end of its Sunday,
 * or of today for the week under way, with the operations dated ahead; a cursor on a week, the latest by default, whose balances end each row.
 * Sliding the cursor or touching a column touches that week, the link to its operations beside its date.
 */
export function BalanceWeeks({ view, history, axis, period, person, today, note }: BalanceWeeksProps): ReactNode {
  const weeks = useMemo(() => balanceWeeks(axis), [axis]);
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
function weekText({ from, to }: Pick<BalanceWeek, 'from' | 'to'>): string {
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
 * date it reads under its knob. Beyond 53 weeks, the cells and the cursor scroll sideways, the latest in view first; the date stays out of the
 * scroll, so that it may run under the names or the amounts.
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
  readonly cells: readonly { readonly member: MemberId; readonly levels: readonly HeatLevel[] }[];
  readonly person: MemberId;
  readonly today: string;
  readonly onTouch: (index: number | undefined) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Less the room the knob keeps on each side (`.scroller`).
  const width = useWidth(box, FALLBACK_WEEKS + KNOB) - KNOB;
  const [scrolled, setScrolled] = useState(0);
  const count = weeks.length;
  const step = count > WEEKS_IN_VIEW ? width / WEEKS_IN_VIEW : Math.min(width / count, MAX_STEP);
  const drawn = step * count;
  const week = weeks[index];
  // The week read kept in view, the last one at first, and when it moves (keyboard, back to the last week); weeks scrolled by hand stay otherwise.
  useLayoutEffect(() => {
    const scroller = box.current;
    if (scroller === null) {
      return;
    }
    const left = step * index;
    if (left < scroller.scrollLeft) {
      scroller.scrollTo({ left });
    } else if (left + step > scroller.scrollLeft + width) {
      scroller.scrollTo({ left: left + step - width });
    }
  }, [index, step, width]);
  // Weeks of a fixed width, gaps of 1 px aside: the row of the person shown runs its trait under the whole box.
  const columns = { gridTemplateColumns: `repeat(${String(count)}, ${String((drawn - count + 1) / count)}px)`, width: drawn };
  return (
    <div className={styles.weeks}>
      <div
        ref={box}
        className={styles.scroller}
        onScroll={(event) => {
          setScrolled(event.currentTarget.scrollLeft);
        }}
      >
        <div
          className={styles.grid}
          aria-hidden="true"
          {...keepTouch}
          onClick={(event) => {
            // The cell under the finger, whose place the browser may round away from `step` over many weeks; between cells, the abscissa.
            const { target, currentTarget } = event;
            const row = target instanceof Element ? target.parentElement : null;
            const x = event.clientX - currentTarget.getBoundingClientRect().left;
            const column =
              target instanceof Element && row !== null && row.parentElement === currentTarget
                ? [...row.children].indexOf(target)
                : Math.max(0, Math.floor(x / step));
            // Beyond the weeks, the box left free on their right under « 30 jours »: a touch elsewhere, letting go.
            onTouch((touched && column === index) || column >= count ? undefined : column);
          }}
        >
          <div className={`${styles.cells ?? ''} ${styles.head ?? ''}`} style={columns}>
            {weeks.map((each) => {
              const month = monthStarting(each);
              return <span key={each.monday}>{month === undefined ? null : monthName(month, 'letter')}</span>;
            })}
          </div>
          {cells.map(({ member, levels }) => (
            <div
              key={member}
              className={`${styles.cells ?? ''} ${styles.row ?? ''} ${member === person ? (styles.person ?? '') : ''}`}
              style={columns}
            >
              {levels.map((level, column) => (
                <i
                  key={weeks[column]?.monday}
                  className={`${styles[level] ?? ''} ${column === index ? ((touched ? styles.touched : styles.cursor) ?? '') : ''}`}
                />
              ))}
            </div>
          ))}
        </div>
        <input
          className={styles.knob}
          type="range"
          min={0}
          max={count - 1}
          step={1}
          value={index}
          aria-label={m.stats_weeks_cursor()}
          aria-valuetext={week === undefined ? undefined : weekText(week)}
          style={{ width: round(step * (count - 1) + KNOB), marginLeft: round(step / 2 - KNOB / 2) }}
          {...keepTouch}
          onChange={(event) => {
            onTouch(Number(event.currentTarget.value));
          }}
        />
      </div>
      {week === undefined ? null : <WeekDate week={week} touched={touched} center={step * (index + 0.5) - scrolled} width={width} today={today} />}
    </div>
  );
}

/** The month (`YYYY-MM`) whose first day falls in the week, from its Monday to its Sunday, whatever days the axis cuts off. */
function monthStarting({ monday }: BalanceWeek): string | undefined {
  const month = addDays(monday, 6).slice(0, 7);
  return `${month}-01` >= monday ? month : undefined;
}

/**
 * The date the cursor reads, centered under its knob (`center`, from the left of the box of the weeks) and kept within the card; touched, the link
 * to every operation of the week beside it; said by screen readers as it changes.
 */
function WeekDate({
  week,
  touched,
  center,
  width,
  today,
}: {
  readonly week: BalanceWeek;
  readonly touched: boolean;
  readonly center: number;
  readonly width: number;
  readonly today: string;
}) {
  const link = useStatsLink();
  const label = useRef<HTMLParagraphElement>(null);
  const [labelWidth, setLabelWidth] = useState(0);
  const opened = touched ? link({ kind: 'days', from: week.from, to: week.to }, 'all') : undefined;
  const count = opened?.count;
  useLayoutEffect(() => {
    setLabelWidth(label.current?.offsetWidth ?? 0);
  }, [week, count]);
  const left = Math.max(-NAMES_ROOM, Math.min(width + AMOUNTS_ROOM - labelWidth, center - labelWidth / 2));
  return (
    <div className={styles.date} aria-live="polite" {...keepTouch}>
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
  );
}
