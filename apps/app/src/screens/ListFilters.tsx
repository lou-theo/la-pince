import type { MemberId } from '@la-pince/core';
import { type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { periodTag } from '../model/dates.ts';
import { fitting } from '../model/fit.ts';
import { isToComplete } from '../model/group.ts';
import type { DeletedOperation } from '../model/history.ts';
import { amountBound, hasAdvanced, isActive, type ListFilter, listing, NO_FILTER, normalized, withoutDeleted } from '../model/listFilter.ts';
import { formatCents } from '../model/money.ts';
import { lowerFirst, typedChoices } from '../model/tags.ts';
import { Avatar } from './Avatar.tsx';
import { FilterSheet } from './FilterSheet.tsx';
import { CloseIcon } from './FormFrame.tsx';
import { TrashIcon } from './GroupEmojiDetail.tsx';
import styles from './ListFilters.module.css';
import { tagColors, tagStyle } from './TagChip.tsx';
import { useToday } from './useToday.ts';
import { type GroupView, meLast, memberOf, shortName } from './view.ts';

interface ListFilterBarProps {
  readonly view: GroupView;
  readonly filter: ListFilter;
  readonly onChange: (filter: ListFilter) => void;
  /** The operations a member deleted, counted on the button of the sheet when the filter shows them. */
  readonly deleted: readonly DeletedOperation[];
  /**
   * The list's band, with its two pills and a summary once a criterion of the sheet is set; or the statistics' band, without the pills, its
   * summary as soon as any filter is set; the statistics never count a deleted operation, and neither show nor change the setting of deletions,
   * kept for the list.
   */
  readonly variant: 'list' | 'stats';
  /** The pill « À compléter » of the list, which takes the focus of the banner that presses it. */
  readonly toCompletePill: RefObject<HTMLButtonElement | null>;
  /** The button « Filtres » or the summary, whichever shows: the sheet can turn one into the other. */
  readonly opener: RefObject<HTMLButtonElement | null>;
  /** The statistics' choice of a person: after « Filtres », as the pills of the list, and before the summary. */
  readonly lead?: ReactNode;
}

/**
 * Filters of the list, in the band under the group's title: « Filtres », an icon alone, then the pills « Me concerne » and « À compléter », or,
 * once a criterion of the sheet is set, a pill that says the filters set and opens the sheet again, and a cross that clears them all. The statistics
 * share them, without the two pills: « Filtres », or the summary of any filter.
 */
export function ListFilterBar({
  view,
  filter: listFilter,
  onChange: onListChange,
  deleted,
  variant,
  toCompletePill,
  opener,
  lead,
}: ListFilterBarProps): ReactNode {
  const stats = variant === 'stats';
  const filter = useMemo(() => (stats ? withoutDeleted(listFilter) : listFilter), [stats, listFilter]);
  const onChange = (next: ListFilter) => {
    onListChange(stats ? { ...next, deleted: listFilter.deleted } : next);
  };
  const dialog = useRef<HTMLDialogElement>(null);
  // The day the period counts from, shared with the sheet.
  const today = useToday();
  // The statistics count no operation that waits: their sheet offers the months and says the results they show.
  const shown = stats ? view.operations : view.alive;
  const kept = useMemo(
    () => listing(shown, deleted, filter, view.me, today).lines.map((line) => line.operation),
    [shown, deleted, filter, view.me, today],
  );
  const open = () => {
    dialog.current?.showModal();
  };
  const summary = variant === 'list' ? hasAdvanced(filter) : isActive(filter);
  // Those of the whole group, not said once « Me concerne » narrows what the pill keeps.
  const toComplete = filter.involvesMe ? 0 : view.waiting.filter(isToComplete).length;
  const filters = (
    <button
      ref={opener}
      className={`${styles.pill ?? ''} ${styles.open ?? ''}`}
      type="button"
      aria-haspopup="dialog"
      aria-label={m.filters_open()}
      onClick={open}
    >
      <SlidersIcon />
    </button>
  );
  return (
    <>
      {summary ? (
        <Summary
          lead={lead}
          view={view}
          filter={filter}
          today={today}
          opener={opener}
          onOpen={open}
          onClear={() => {
            onChange(NO_FILTER);
          }}
        />
      ) : variant === 'list' ? (
        <div className={styles.pills} role="group" aria-label={m.filters_label()}>
          {filters}
          <button
            className={styles.pill}
            type="button"
            aria-pressed={filter.involvesMe}
            onClick={() => {
              onChange({ ...filter, involvesMe: !filter.involvesMe });
            }}
          >
            {m.filters_involves_me()}
          </button>
          <button
            ref={toCompletePill}
            className={styles.pill}
            type="button"
            aria-pressed={filter.toComplete}
            aria-label={
              toComplete === 0
                ? undefined
                : toComplete === 1
                  ? m.filters_to_complete_one()
                  : m.filters_to_complete_count({ count: String(toComplete) })
            }
            onClick={() => {
              onChange({ ...filter, toComplete: !filter.toComplete });
            }}
          >
            {m.filters_to_complete()}
            {toComplete === 0 ? null : <span className={styles.pillCount}>{toComplete}</span>}
          </button>
        </div>
      ) : (
        <div className={styles.pills}>
          {filters}
          {lead}
        </div>
      )}
      <FilterSheet
        dialog={dialog}
        view={view}
        filter={filter}
        today={today}
        shown={shown}
        kept={kept}
        withDeleted={!stats}
        onChange={onChange}
        onClose={() => {
          // Browsers give the focus back to the opener by themselves, unless the sheet replaced it; a test environment may not.
          opener.current?.focus();
        }}
      />
    </>
  );
}

interface SummaryProps {
  readonly lead: ReactNode;
  readonly view: GroupView;
  readonly filter: ListFilter;
  readonly today: string;
  readonly opener: RefObject<HTMLButtonElement | null>;
  readonly onOpen: () => void;
  readonly onClear: () => void;
}

// Room kept for « +N » at the end of the pill, its rule included, in rem: as wide as « +12 ».
const MORE_ROOM = 2.25;

/** One pill for the filters set, parted by thin rules: as many as the band has room for, the first one always, the others counted in « +N ». */
function Summary({ lead, view, filter, today, opener, onOpen, onClear }: SummaryProps) {
  const tags = summaryTags(view, filter, today);
  // What the tags say, which a filter or a tag renamed by another phone can change without changing their number.
  const texts = tags.map((tag) => tag.text).join('\n');
  const room = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const [hidden, setHidden] = useState(0);
  // Measured against what the band leaves the pill, which is itself as wide as the tags it shows.
  useLayoutEffect(() => {
    const button = opener.current;
    const [space, element] = [room.current, box.current];
    if (button === null || space === null || element === null) {
      return;
    }
    const width = (part: Element) => part.getBoundingClientRect().width;
    const count = () => {
      // What the pill adds around its tags: its icon, its padding.
      const around = width(button) - width(element);
      // Every tag shown at its own width, for the time of this read alone.
      element.dataset.measuring = '';
      const widths = [...element.querySelectorAll('[data-tag]')].map(width);
      delete element.dataset.measuring;
      const rem = Number(getComputedStyle(document.documentElement).fontSize.replace('px', ''));
      const gap = Number(getComputedStyle(element).columnGap.replace('px', ''));
      setHidden(widths.length - fitting(widths, { gap, room: width(space) - around, more: MORE_ROOM * rem }));
    };
    count();
    const observer = new ResizeObserver(count);
    observer.observe(space);
    return () => {
      observer.disconnect();
    };
  }, [opener, texts]);
  return (
    <div className={styles.summary}>
      {lead}
      <div ref={room} className={styles.room}>
        <button
          ref={opener}
          className={styles.summaryButton}
          type="button"
          aria-haspopup="dialog"
          aria-label={`${m.filters_edit()} ${tags.map((tag) => tag.text).join(', ')}`}
          onClick={onOpen}
        >
          <SlidersIcon />
          <span ref={box} className={styles.tags}>
            {tags.map((tag, index) => (
              <span
                key={tag.key}
                data-tag=""
                className={`${styles.tag ?? ''} ${tag.strong ? (styles.strong ?? '') : ''} ${tag.deleted ? (styles.deletedTag ?? '') : ''} ${tag.hue === undefined ? '' : `${tagColors} ${styles.typedTag ?? ''}`}`}
                style={tag.hue === undefined ? undefined : tagStyle(tag.hue)}
                hidden={index >= tags.length - hidden}
              >
                {tag.content}
              </span>
            ))}
            {hidden > 0 ? <span className={`${styles.tag ?? ''} ${styles.more ?? ''}`}>{m.filters_more({ count: String(hidden) })}</span> : null}
          </span>
        </button>
      </div>
      <button className={styles.clear} type="button" aria-label={m.filters_reset()} onClick={onClear}>
        <CloseIcon />
      </button>
    </div>
  );
}

interface Tag {
  readonly key: string;
  readonly content: ReactNode;
  /** What the tag says, in the label of the summary. */
  readonly text: string;
  /** A value said alone (an amount, a day), bolder than a label followed by faces. */
  readonly strong: boolean;
  /** The setting of deletions, in the color of danger. */
  readonly deleted: boolean;
  /** A tag of the group, in the colors of its type's hue. */
  readonly hue?: number;
}

/** One tag per filter set, in the order of the sheet, the two pills first since they have no place there. */
function summaryTags(view: GroupView, filter: ListFilter, today: string): Tag[] {
  const tags: Tag[] = [];
  const value = (key: string, text: string) => {
    tags.push({ key, content: <span className={styles.tagText}>{text}</span>, text, strong: true, deleted: false });
  };
  const people = (key: string, label: string, members: readonly MemberId[]) => {
    // Only the sentence names me last: the faces keep the order of the group.
    const names = meLast(view, members)
      .map((id) => shortName(view, id, 'object'))
      .join(', ');
    tags.push({ key, content: <Faces view={view} label={label} members={members} />, text: `${label} ${names}`, strong: false, deleted: false });
  };
  if (filter.involvesMe) {
    value('me', m.filters_involves_me());
  }
  if (filter.toComplete) {
    value('toComplete', m.filters_to_complete());
  }
  const search = filter.search.trim();
  if (normalized(search) !== '') {
    value('search', m.filters_tag_search({ text: search }));
  }
  if (filter.kind !== 'all') {
    value('kind', { expense: m.filters_kind_expense, reimbursement: m.filters_kind_reimbursement, income: m.filters_kind_income }[filter.kind]());
  }
  if (filter.deleted !== 'hidden') {
    const text = filter.deleted === 'with' ? m.filters_tag_deleted_with() : m.filters_tag_deleted_only();
    tags.push({
      key: 'deleted',
      content: (
        <>
          <TrashIcon />
          <span className={styles.tagText}>{text}</span>
        </>
      ),
      text,
      strong: true,
      deleted: true,
    });
  }
  if (filter.payers.length > 0) {
    people('payers', m.filters_tag_payers(), filter.payers);
  }
  if (filter.involved.length > 0) {
    // « Au moins un » said only where it changes something, from two members.
    people(
      'involved',
      filter.involvedMode === 'any' && filter.involved.length > 1 ? m.filters_tag_involved_any() : m.filters_tag_involved(),
      filter.involved,
    );
  }
  for (const { type, tag } of typedChoices(filter.tags, view)) {
    const text = tag === null ? m.filters_tag_none({ type: lowerFirst(type.name) }) : tag.name;
    tags.push({
      key: JSON.stringify(['tag', type.id, tag?.id ?? null]),
      content: (
        <>
          <TagOutlineIcon />
          <span className={styles.tagText}>{text}</span>
        </>
      ),
      text,
      strong: true,
      deleted: false,
      ...(tag === null ? {} : { hue: type.hue }),
    });
  }
  const min = amountBound(filter.minAmount);
  if (min !== undefined) {
    value('min', m.filters_tag_min({ amount: formatCents(min) }));
  }
  const max = amountBound(filter.maxAmount);
  if (max !== undefined) {
    value('max', m.filters_tag_max({ amount: formatCents(max) }));
  }
  const period = periodTag(filter.period, today);
  if (period !== undefined) {
    value('period', period);
  }
  return tags;
}

// Faces shown in a tag before « +N »: more would push the other tags out.
const MAX_FACES = 3;

/** « De » or « Pour » and the faces of the members, overlapping. */
function Faces({ view, label, members }: { readonly view: GroupView; readonly label: string; readonly members: readonly MemberId[] }) {
  const more = members.length - MAX_FACES;
  return (
    <>
      <span className={styles.tagLabel}>{label}</span>
      <span className={styles.faces}>
        {members.slice(0, MAX_FACES).map((id) => (
          <span key={id} className={styles.face}>
            <Avatar member={memberOf(view, id)} view={view} />
          </span>
        ))}
      </span>
      {more > 0 ? <span className={styles.facesMore}>{m.filters_more({ count: String(more) })}</span> : null}
    </>
  );
}

function TagOutlineIcon() {
  return (
    <svg
      className={styles.tagIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />
      <circle cx="7.5" cy="7.5" r="1.3" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg className={styles.pillIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}
