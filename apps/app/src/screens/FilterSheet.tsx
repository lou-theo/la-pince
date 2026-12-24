import type { MemberId } from '@la-pince/core';
import { type ReactNode, type RefObject, useId, useMemo, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { calendarMonths, type DaysDraft, draftOf, monthOf } from '../model/calendar.ts';
import { daysChoice, DEFAULT_PERIOD, type Period } from '../model/dates.ts';
import type { ShownOperation } from '../model/group.ts';
import { amountBound, commonKind, isActive, type ListFilter, NO_FILTER, toggleTag } from '../model/listFilter.ts';
import { choiceOf, typedChoices } from '../model/tags.ts';
import { Avatar } from './Avatar.tsx';
import { Chevron } from './Chevron.tsx';
import { DatesSheet } from './DatesSheet.tsx';
import styles from './ListFilters.module.css';
import { ChoiceChip, TagFilterSheet } from './TagFilterSheet.tsx';
import { useBackdropClose } from './useBackdropClose.ts';
import { type GroupView, memberOf, shortName } from './view.ts';

interface FilterSheetProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly view: GroupView;
  readonly filter: ListFilter;
  /** The day of the phone, `YYYY-MM-DD`, which the period counts from. */
  readonly today: string;
  /** The operations the filters choose among, which give the calendar its months. */
  readonly shown: readonly ShownOperation[];
  /** Operations the filters keep, deleted ones shown included, counted on the button that closes the sheet. */
  readonly kept: readonly ShownOperation[];
  /** The sheet offers the setting of deletions: the list's does, the statistics' does not. */
  readonly withDeleted: boolean;
  readonly onChange: (filter: ListFilter) => void;
  readonly onClose: () => void;
}

/**
 * The sheet of the filters, rising from the bottom, a native modal dialog, one setting a line: search by title, kind, deleted operations, who paid,
 * who is involved, tags, amounts and period. Each change applies at once to the list behind; « Voir N dépenses », Escape or a touch on the backdrop
 * close it, the filters staying.
 */
export function FilterSheet({ dialog, view, filter, today, shown, kept, withDeleted, onChange, onClose }: FilterSheetProps): ReactNode {
  const titleId = useId();
  const submit = useRef<HTMLButtonElement>(null);
  const backdrop = useBackdropClose(dialog);
  const set = (changes: Partial<ListFilter>) => {
    onChange({ ...filter, ...changes });
  };
  const close = () => {
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      aria-labelledby={titleId}
      onClose={(event) => {
        // React lets the close of the grid, inside, bubble up here.
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      {...backdrop}
    >
      <div className={styles.sheetContent}>
        <span className={styles.handle} aria-hidden="true" />
        <div className={styles.sheetHead}>
          <h2 id={titleId} className={styles.sheetTitle}>
            {m.filters_title()}
          </h2>
          {isActive(filter) ? (
            <button
              className={styles.textButton}
              type="button"
              onClick={() => {
                onChange(NO_FILTER);
                // This button leaves with the filters: the focus goes to the one that shows the result.
                submit.current?.focus({ preventScroll: true });
              }}
            >
              {m.filters_clear()}
            </button>
          ) : null}
        </div>
        <label className={styles.search}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </svg>
          <input
            type="search"
            value={filter.search}
            placeholder={m.filters_search()}
            aria-label={m.filters_search()}
            autoComplete="off"
            onChange={(event) => {
              set({ search: event.target.value });
            }}
          />
        </label>
        <div className={styles.kinds}>
          <Segmented
            label={m.filters_kind()}
            value={filter.kind}
            options={[
              ['all', m.filters_kind_all()],
              ['expense', m.filters_kind_expense()],
              ['reimbursement', m.filters_kind_reimbursement()],
              ['income', m.filters_kind_income()],
            ]}
            onChange={(kind) => {
              set({ kind });
            }}
          />
        </div>
        {withDeleted ? (
          <div className={styles.row}>
            <h3 className={styles.rowTitle}>{m.filters_deleted()}</h3>
            <Segmented
              label={m.filters_deleted()}
              value={filter.deleted}
              options={[
                ['hidden', m.filters_deleted_hidden()],
                ['with', m.filters_deleted_with()],
                ['only', m.filters_deleted_only()],
              ]}
              onChange={(deleted) => {
                set({ deleted });
              }}
            />
          </div>
        ) : null}
        <People
          view={view}
          title={m.filters_payers()}
          add={m.filters_add_payer()}
          chosen={filter.payers}
          onChange={(payers) => {
            set({ payers });
          }}
        />
        <People
          view={view}
          title={m.filters_involved()}
          add={m.filters_add_involved()}
          chosen={filter.involved}
          onChange={(involved) => {
            set({ involved });
          }}
        >
          {/* With one member, all of them or at least one is the same. */}
          {filter.involved.length < 2 ? null : (
            <Segmented
              className={styles.involvedMode}
              label={m.filters_involved()}
              value={filter.involvedMode}
              options={[
                ['all', m.filters_involved_all()],
                ['any', m.filters_involved_any()],
              ]}
              onChange={(involvedMode) => {
                set({ involvedMode });
              }}
            />
          )}
        </People>
        <TagsRow view={view} filter={filter} onChange={onChange} />
        <div className={styles.pair}>
          <AmountBox
            label={m.filters_min()}
            placeholder={m.filters_min_placeholder()}
            value={filter.minAmount}
            onChange={(minAmount) => {
              set({ minAmount });
            }}
          />
          <AmountBox
            label={m.filters_max()}
            placeholder={m.filters_max_placeholder()}
            value={filter.maxAmount}
            onChange={(maxAmount) => {
              set({ maxAmount });
            }}
          />
        </div>
        <PeriodRow
          shown={shown}
          period={filter.period}
          today={today}
          onChange={(period) => {
            set({ period });
          }}
        />
        <button ref={submit} className={styles.submit} type="button" onClick={close}>
          {showLabel(kept)}
        </button>
      </div>
    </dialog>
  );
}

/** The lines kept, named « dépenses », « remboursements » or « revenus » when they are all of one kind, « résultats » when mixed. */
function showLabel(kept: readonly ShownOperation[]): string {
  const count = kept.length;
  const kind = commonKind(kept);
  if (kind === undefined) {
    return m.filters_show_none();
  }
  if (kind === 'mixed') {
    return m.filters_show_mixed({ count: String(count) });
  }
  const words = {
    expense: { one: m.filters_show_one, many: m.filters_show },
    reimbursement: { one: m.filters_show_reimbursements_one, many: m.filters_show_reimbursements },
    income: { one: m.filters_show_incomes_one, many: m.filters_show_incomes },
  }[kind];
  return count === 1 ? words.one() : words.many({ count: String(count) });
}

interface SegmentedProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly (readonly [T, string])[];
  readonly onChange: (value: T) => void;
  /** Where the switch stands in its line. */
  readonly className?: string | undefined;
}

/** A small switch between a few choices, the one in force pressed. */
function Segmented<T extends string>({ label, value, options, onChange, className }: SegmentedProps<T>) {
  return (
    <div className={`${styles.segmented ?? ''} ${className ?? ''}`} role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button
          key={option}
          className={styles.segment}
          type="button"
          aria-pressed={option === value}
          onClick={() => {
            onChange(option);
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

interface PeopleProps {
  readonly view: GroupView;
  readonly title: string;
  /** Label of the button that opens the grid of the members. */
  readonly add: string;
  readonly chosen: readonly MemberId[];
  readonly onChange: (chosen: MemberId[]) => void;
  /** What goes under the line. */
  readonly children?: ReactNode;
}

/** The members chosen only, each a face whose cross removes them, then « + », which opens the grid of the whole group. */
function People({ view, title, add, chosen, onChange, children }: PeopleProps) {
  const picker = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // The choice in the grid, applied by « Valider » only, taken from the members chosen at each opening.
  const [draft, setDraft] = useState<readonly MemberId[]>(chosen);
  return (
    <section className={styles.row} aria-labelledby={titleId}>
      <h3 id={titleId} className={styles.rowTitle}>
        {title}
      </h3>
      <ul className={styles.chosen}>
        {chosen.map((id) => {
          const member = memberOf(view, id);
          return (
            <li key={id}>
              <button
                className={styles.badge}
                type="button"
                aria-label={id === view.me ? m.filters_remove_me() : m.filters_remove({ name: memberOf(view, id).name })}
                onClick={() => {
                  onChange(chosen.filter((other) => other !== id));
                }}
              >
                <span className={styles.badgeAvatar}>
                  <Avatar member={member} view={view} />
                  <span className={styles.remove} aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                      <path d="M7 7l10 10M17 7L7 17" />
                    </svg>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        <li>
          <button
            className={styles.add}
            type="button"
            aria-label={add}
            aria-haspopup="dialog"
            onClick={() => {
              setDraft(chosen);
              picker.current?.showModal();
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </li>
      </ul>
      {children}
      <PeoplePicker dialog={picker} view={view} title={title} draft={draft} onDraft={setDraft} onChange={onChange} />
    </section>
  );
}

interface PeoplePickerProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly view: GroupView;
  readonly title: string;
  readonly draft: readonly MemberId[];
  readonly onDraft: (draft: readonly MemberId[]) => void;
  readonly onChange: (chosen: MemberId[]) => void;
}

/**
 * The grid of the group's members, five a row, over the sheet: a touch picks or drops one, « Aucun » drops them all, « Valider · N personnes »
 * applies the choice; Escape or a touch on the backdrop leave it as it was.
 */
function PeoplePicker({ dialog, view, title, draft, onDraft, onChange }: PeoplePickerProps) {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const close = () => {
    dialog.current?.close();
  };
  // The members in the order of the group, whatever the order of the touches; those who left it, which the grid cannot show, stay picked until
  // « Aucun ».
  const picked = [
    ...view.members.filter((member) => draft.includes(member.id)).map((member) => member.id),
    ...draft.filter((id) => !view.members.some((member) => member.id === id)),
  ];
  return (
    <dialog ref={dialog} className={styles.sheet} aria-labelledby={titleId} {...backdrop}>
      <div className={styles.sheetContent}>
        <span className={styles.handle} aria-hidden="true" />
        <div className={styles.sheetHead}>
          <h2 id={titleId} className={styles.sheetTitle}>
            {title}
          </h2>
          <button
            className={styles.textButton}
            type="button"
            onClick={() => {
              onDraft([]);
            }}
          >
            {m.filters_pick_none()}
          </button>
        </div>
        <ul className={styles.grid}>
          {view.members.map((member) => {
            const pressed = draft.includes(member.id);
            return (
              <li key={member.id}>
                <button
                  className={styles.cell}
                  type="button"
                  aria-pressed={pressed}
                  aria-label={view.nameOf(member.id)}
                  title={view.nameOf(member.id)}
                  onClick={() => {
                    onDraft(pressed ? draft.filter((id) => id !== member.id) : [...draft, member.id]);
                  }}
                >
                  <span className={styles.cellAvatar}>
                    <Avatar member={member} view={view} />
                    {pressed ? (
                      <span className={styles.remove} aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M6 12.5l4 4L18 8" />
                        </svg>
                      </span>
                    ) : null}
                  </span>
                  <span className={styles.cellName}>{shortName(view, member.id)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <button
          className={styles.submit}
          type="button"
          onClick={() => {
            onChange(picked);
            close();
          }}
        >
          {picked.length === 0
            ? m.filters_pick_submit_none()
            : picked.length === 1
              ? m.filters_pick_submit_one()
              : m.filters_pick_submit({ count: String(picked.length) })}
        </button>
      </div>
    </dialog>
  );
}

interface TagsRowProps {
  readonly view: GroupView;
  readonly filter: ListFilter;
  readonly onChange: (filter: ListFilter) => void;
}

/** The line « Étiquettes »: the tags chosen, each dropped by a touch, or « Toutes », and the chevron that opens the sheet of the tags. */
function TagsRow({ view, filter, onChange }: TagsRowProps) {
  const sheet = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const chosen = typedChoices(filter.tags, view);
  // No tag in the group, « Sans <type> » would keep everything: the line shows once a tag exists, archived ones included. The sheet stays mounted
  // without it, open while its last choice is dropped in a group whose tags another phone deleted.
  const shown = view.tags.length > 0 || filter.tags.length > 0;
  return (
    <>
      {shown ? (
        <section className={styles.tagsRow} aria-labelledby={titleId}>
          <h3 id={titleId} className={styles.rowTitle}>
            {m.filters_tags()}
          </h3>
          <div className={styles.tagsChosen}>
            {chosen.map((choice) => (
              <ChoiceChip
                key={JSON.stringify([choice.type.id, choice.tag?.id ?? null])}
                choice={choice}
                chosen
                onClick={() => {
                  onChange(toggleTag(filter, choiceOf(choice)));
                }}
              />
            ))}
          </div>
          <button
            className={styles.tagsOpen}
            type="button"
            // The word shown kept in the name, for a voice command that says it.
            aria-label={chosen.length === 0 ? `${m.filters_tags_all()}, ${m.filters_tags_choose()}` : m.filters_tags_choose()}
            aria-haspopup="dialog"
            onClick={() => {
              sheet.current?.showModal();
            }}
          >
            {chosen.length === 0 ? m.filters_tags_all() : null}
            <Chevron />
          </button>
        </section>
      ) : null}
      <TagFilterSheet dialog={sheet} view={view} filter={filter} onChange={onChange} />
    </>
  );
}

function AmountBox({
  label,
  placeholder,
  value,
  onChange,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const unreadable = value.trim() !== '' && amountBound(value) === undefined;
  return (
    <label className={styles.box}>
      <span className={styles.boxLabel}>{label}</span>
      <input
        className={styles.boxInput}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        aria-invalid={unreadable ? true : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </label>
  );
}

interface PeriodRowProps {
  readonly shown: readonly ShownOperation[];
  readonly period: Period;
  readonly today: string;
  readonly onChange: (period: Period) => void;
}

/**
 * « 30 jours », « 12 mois », « Tout » and « Dates », which opens the calendar and then shows the days chosen; « 12 mois », the period the list starts
 * from, is framed when no other is chosen, without a cross; another choice in force carries a cross that goes back to it, and a touch on it does too,
 * or opens the calendar again for days.
 */
function PeriodRow({ shown, period, today, onChange }: PeriodRowProps) {
  const calendar = useRef<HTMLDialogElement>(null);
  // The calendar's choice, applied by its button only, and its month, both taken from the period at each opening.
  const [draft, setDraft] = useState<DaysDraft>(() => draftOf(period));
  const [month, setMonth] = useState(() => monthOf(today));
  const months = useMemo(() => {
    const days = shown.map((operation) => operation.date);
    return calendarMonths(period.kind === 'days' ? [...days, period.from] : days, today);
  }, [period, shown, today]);
  const openCalendar = () => {
    setDraft(draftOf(period));
    setMonth(period.kind === 'days' ? monthOf(period.from) : monthOf(today));
    calendar.current?.showModal();
  };
  const clear = () => {
    onChange(DEFAULT_PERIOD);
  };
  const fixed = (kind: 'last30' | 'last12' | 'all', label: string) => (
    <Choice active={period.kind === kind} onClear={kind === DEFAULT_PERIOD.kind ? undefined : clear}>
      <button
        className={styles.choiceButton}
        type="button"
        aria-pressed={period.kind === kind}
        onClick={() => {
          if (period.kind === kind) {
            clear();
          } else {
            onChange({ kind });
          }
        }}
      >
        {label}
      </button>
    </Choice>
  );
  return (
    <>
      <div className={styles.period}>
        <section className={styles.choices} aria-label={m.filters_period()}>
          {fixed('last30', m.filters_period_last30())}
          {fixed('last12', m.filters_period_last12())}
          {fixed('all', m.filters_period_all())}
          <Choice active={period.kind === 'days'} onClear={clear}>
            <button
              className={styles.choiceButton}
              type="button"
              aria-pressed={period.kind === 'days'}
              aria-haspopup="dialog"
              // The days shown kept in the name, for a voice command that says them.
              aria-label={period.kind === 'days' ? m.filters_period_dates_chosen({ days: daysChoice(period.from, period.to, today) }) : undefined}
              onClick={openCalendar}
            >
              {period.kind === 'days' ? (
                daysChoice(period.from, period.to, today)
              ) : (
                <>
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="3" y="5" width="18" height="16" rx="2" />
                    <path d="M3 10h18M8 3v4M16 3v4" />
                  </svg>
                  {m.filters_period_dates()}
                </>
              )}
            </button>
          </Choice>
        </section>
      </div>
      <DatesSheet
        dialog={calendar}
        today={today}
        draft={draft}
        onDraft={setDraft}
        month={month}
        months={months}
        onMonth={setMonth}
        onApply={onChange}
      />
    </>
  );
}

/** A choice of the period, framed when in force, with the cross that drops it beside it, a button of its own, unless it cannot be dropped. */
function Choice({
  active,
  onClear,
  children,
}: {
  readonly active: boolean;
  readonly onClear: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  return (
    <span className={styles.choice} data-active={active}>
      {children}
      {active && onClear !== undefined ? (
        <button className={styles.choiceClear} type="button" aria-label={m.filters_period_clear()} onClick={onClear}>
          <span aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </span>
        </button>
      ) : null}
    </span>
  );
}
