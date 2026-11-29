import { type ReactNode, type RefObject, useId } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { addMonths, dayPlace, type DaysDraft, monthGrid, monthTitle, NO_DAYS, periodOf, pickDay } from '../model/calendar.ts';
import { compactDay, daysText, formatDay, type Period } from '../model/dates.ts';
import styles from './DatesSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';

interface DatesSheetProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly today: string;
  readonly draft: DaysDraft;
  readonly onDraft: (draft: DaysDraft) => void;
  /** The month shown, `YYYY-MM`, and the first and last the arrows reach. */
  readonly month: string;
  readonly months: { readonly first: string; readonly last: string };
  readonly onMonth: (month: string) => void;
  readonly onApply: (period: Period) => void;
}

// Letters of the days of a French week, from Monday, with their names for a screen reader.
const WEEKDAYS = [
  ['L', 'lundi'],
  ['M', 'mardi'],
  ['M', 'mercredi'],
  ['J', 'jeudi'],
  ['V', 'vendredi'],
  ['S', 'samedi'],
  ['D', 'dimanche'],
] as const;

/**
 * The calendar of the period, over the sheet of the filters, one month at a time: a touch sets the first day, the next one the last; « Effacer »
 * drops both; the button at the bottom applies the days, Escape or a touch on the backdrop leave the period as it was.
 */
export function DatesSheet({ dialog, today, draft, onDraft, month, months, onMonth, onApply }: DatesSheetProps): ReactNode {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const grid = monthGrid(month);
  return (
    <dialog ref={dialog} className={styles.sheet} aria-labelledby={titleId} {...backdrop}>
      <div className={styles.sheetContent}>
        <span className={styles.handle} aria-hidden="true" />
        <div className={styles.sheetHead}>
          <h2 id={titleId} className={styles.sheetTitle}>
            {m.dates_title()}
          </h2>
          <button
            className={styles.textButton}
            type="button"
            onClick={() => {
              onDraft(NO_DAYS);
            }}
          >
            {m.dates_clear()}
          </button>
        </div>
        <div className={styles.bounds}>
          <Bound
            label={m.dates_from()}
            day={draft.from}
            today={today}
            editing={draft.editing === 'from'}
            onEdit={() => {
              onDraft({ ...draft, editing: 'from' });
            }}
          />
          <Bound
            label={m.dates_to()}
            day={draft.to}
            today={today}
            editing={draft.editing === 'to'}
            // Without a first day, the next touch sets it whichever box is framed.
            disabled={draft.from === undefined}
            onEdit={() => {
              onDraft({ ...draft, editing: 'to' });
            }}
          />
        </div>
        <div className={styles.monthHead}>
          <button
            className={styles.arrow}
            type="button"
            aria-label={m.dates_previous()}
            disabled={month <= months.first}
            onClick={() => {
              onMonth(addMonths(month, -1));
            }}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <h3 className={styles.monthTitle} aria-live="polite">
            {monthTitle(month)}
          </h3>
          <button
            className={styles.arrow}
            type="button"
            aria-label={m.dates_next()}
            disabled={month >= months.last}
            onClick={() => {
              onMonth(addMonths(month, 1));
            }}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
        <div className={styles.days}>
          {WEEKDAYS.map(([letter, name]) => (
            <abbr key={name} className={styles.weekday} title={name}>
              {letter}
            </abbr>
          ))}
          {grid.days.map((day, index) => (
            <button
              key={day}
              className={styles.day}
              // The 1st under its weekday, the others following.
              style={index === 0 ? { gridColumnStart: grid.before + 1 } : undefined}
              data-place={dayPlace(draft, day)}
              type="button"
              aria-label={formatDay(day)}
              aria-pressed={dayPlace(draft, day) !== 'out'}
              aria-current={day === today ? 'date' : undefined}
              onClick={() => {
                onDraft(pickDay(draft, day));
              }}
            >
              {Number(day.slice(8, 10))}
            </button>
          ))}
        </div>
        <button
          className={styles.submit}
          type="button"
          onClick={() => {
            onApply(periodOf(draft));
            dialog.current?.close();
          }}
        >
          {draft.from === undefined ? m.dates_submit_none() : daysText(draft.from, draft.to, today, 'long')}
        </button>
      </div>
    </dialog>
  );
}

interface BoundProps {
  readonly label: string;
  readonly day: string | undefined;
  readonly today: string;
  /** Whether the next touch on a day sets this bound. */
  readonly editing: boolean;
  readonly disabled?: boolean;
  readonly onEdit: () => void;
}

/** « Du » or « Au » and its day, a touch making it the bound the calendar sets next. */
function Bound({ label, day, today, editing, disabled, onEdit }: BoundProps) {
  const text = day === undefined ? m.dates_unset() : compactDay(day, today);
  return (
    <button className={styles.bound} type="button" aria-label={`${label} ${text}`} aria-pressed={editing} disabled={disabled} onClick={onEdit}>
      <span className={styles.boundLabel}>{label}</span>
      <span className={day === undefined ? styles.boundUnset : styles.boundDay}>{text}</span>
    </button>
  );
}
