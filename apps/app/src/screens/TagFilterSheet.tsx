import { type ReactNode, type RefObject, useId, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { hasTag, type ListFilter, toggleTag } from '../model/listFilter.ts';
import { archivedTagsOf, byName, liveTagsOf, lowerFirst, searchTags, type TypedChoice } from '../model/tags.ts';
import filters from './ListFilters.module.css';
import { TagChip, TagTypeName } from './TagChip.tsx';
import styles from './TagFilterSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import type { GroupView } from './view.ts';

interface ChoiceChipProps {
  readonly choice: TypedChoice;
  readonly chosen: boolean;
  /** Marks an archived tag, as the sheet does; the line of the filters leaves it out. */
  readonly archived?: boolean;
  readonly onClick: () => void;
}

/** A tag to choose or drop in the filters, in the colors of its type, or « Sans <type> » in neutral colors. */
export function ChoiceChip({ choice: { type, tag }, chosen, archived = false, onClick }: ChoiceChipProps): ReactNode {
  if (tag !== null) {
    return <TagChip name={tag.name} hue={type.hue} state={chosen ? 'chosen' : 'plain'} archived={archived && tag.archived} onClick={onClick} />;
  }
  const name = m.filters_tag_none({ type: lowerFirst(type.name) });
  return (
    <button className={styles.none} type="button" aria-pressed={chosen} aria-label={chosen ? m.tag_chip_chosen({ name }) : name} onClick={onClick}>
      {chosen ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      ) : null}
      {name}
    </button>
  );
}

interface TagFilterSheetProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly view: GroupView;
  readonly filter: ListFilter;
  readonly onChange: (filter: ListFilter) => void;
}

/**
 * The tags to filter by, over the sheet of the filters (decision `docs/decisions/etiquettes.md`, point 15): a search, then a section per type with
 * its tags by name, the archived ones after them and marked, and « Sans <type> » last. A touch chooses or drops at once, as the rest of the sheet;
 * « OK », Escape or the backdrop close it.
 */
export function TagFilterSheet({ dialog, view, filter, onChange }: TagFilterSheetProps): ReactNode {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const found = searching ? searchTags(view.tags, query) : [];
  const sections = view.tagTypes
    .map((type) => ({
      type,
      tags: searching
        ? byName(found.filter((tag) => tag.type === type.id))
        : [...liveTagsOf(view.tags, type.id), ...archivedTagsOf(view.tags, type.id)],
    }))
    .filter((section) => !searching || section.tags.length > 0);
  const toggle = (choice: TypedChoice) => {
    onChange(toggleTag(filter, { type: choice.type.id, tag: choice.tag?.id ?? null }));
  };
  const chip = (choice: TypedChoice) => (
    <ChoiceChip
      key={choice.tag?.id ?? ''}
      choice={choice}
      chosen={hasTag(filter, { type: choice.type.id, tag: choice.tag?.id ?? null })}
      archived
      onClick={() => {
        toggle(choice);
      }}
    />
  );
  return (
    <dialog
      ref={dialog}
      className={filters.sheet}
      aria-labelledby={titleId}
      onClose={() => {
        setQuery('');
      }}
      {...backdrop}
    >
      <div className={filters.sheetContent}>
        <span className={filters.handle} aria-hidden="true" />
        <div className={filters.sheetHead}>
          <h2 id={titleId} className={filters.sheetTitle}>
            {m.filters_tags()}
          </h2>
          <button
            className={styles.done}
            type="button"
            onClick={() => {
              dialog.current?.close();
            }}
          >
            {m.filters_tags_ok()}
          </button>
        </div>
        <label className={filters.search}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4 4" />
          </svg>
          <input
            type="search"
            value={query}
            placeholder={m.filters_tags_search()}
            aria-label={m.filters_tags_search()}
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
        {searching && sections.length === 0 ? <p className={styles.empty}>{m.group_tags_none_found({ query: query.trim() })}</p> : null}
        {sections.map(({ type, tags }, index) => {
          const headId = `${titleId}-${String(index)}`;
          return (
            <section key={type.id} className={styles.type} aria-labelledby={headId}>
              <h3 id={headId} className={styles.head}>
                <TagTypeName name={type.name} hue={type.hue} />
              </h3>
              <div className={styles.tags}>
                {tags.map((tag) => chip({ type, tag }))}
                {/* A search looks for tags: « Sans <type> » is none. */}
                {searching ? null : chip({ type, tag: null })}
              </div>
            </section>
          );
        })}
      </div>
    </dialog>
  );
}
