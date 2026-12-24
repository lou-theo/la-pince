import { MAX_TAG_NAME_LENGTH, MAX_TAG_TYPES, type Tag, type TagType, type TagTypeId } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';

import { tagErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { archivedTagsOf, byName, expensesOf, liveTagsOf, searchTags, type TagUses, tagUses } from '../model/tags.ts';
import { Chevron } from './Chevron.tsx';
import { EditOffline } from './EditOffline.tsx';
import picker from './EmojiPicker.module.css';
import { SearchIcon } from './EmojiPicker.tsx';
import styles from './GroupTags.module.css';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import { ArchiveIcon, tagColors, tagStyle, TagTypeName } from './TagChip.tsx';
import { useCreateTag } from './useCreateTag.ts';
import type { GroupView } from './view.ts';

export const TAGS_LIST = '/moi/groupe/etiquettes';
// The type unfolded, kept in the address for the way back from a tag: absent or unknown, the first; empty, none.
const TYPE_PARAM = 'type';

/** The settings of a type being created, an address no type takes, their ids being drawn as UUIDs. */
export const NEW_TYPE = `${TAGS_LIST}/types/nouveau`;

/** The settings of a type. */
export const typeSettingsAddress = (type: TagType): string => `${TAGS_LIST}/types/${encodeURIComponent(type.id)}`;

/** The address of the list with `type` unfolded, or none for an empty one. */
export const typeAddress = (type: TagTypeId | ''): string => `${TAGS_LIST}?${new URLSearchParams({ [TYPE_PARAM]: type }).toString()}`;

/** How a tag is used, as its line says it: « archivée », « 1 dépense », « 28 dépenses », nothing for one offered that no expense carries. */
export function describeUse(uses: TagUses, tag: Tag): string | undefined {
  const expenses = expensesOf(uses, tag.id);
  const counted = expenses === 0 ? undefined : countExpenses(expenses);
  if (!tag.archived) {
    return counted;
  }
  return counted === undefined ? m.group_tags_archived_mark() : `${m.group_tags_archived_mark()} · ${counted}`;
}

function countExpenses(expenses: number): string {
  return expenses === 1 ? m.group_emoji_expenses_one() : m.group_emoji_expenses({ count: String(expenses) });
}

/**
 * The screen of the group's tags (decision `docs/decisions/etiquettes.md`, point 17), open from the tab Le groupe: a search, then a section per type
 * in its color, one unfolded at a time on its tags in the order of their names, the way to add one and its archived tags, « … » leading to its
 * settings; « Ajouter un type » at the bottom. A search shows every tag found under its type instead, archived ones marked. Open offline too, where
 * adding needs the network.
 */
export function GroupTags({ view }: { readonly view: GroupView }): ReactNode {
  const [query, setQuery] = useState('');
  const [, navigate] = useLocation();
  const searchId = useId();
  const requested = new URLSearchParams(useSearch()).get(TYPE_PARAM);
  // A type deleted meanwhile, or unknown, falls back to the first, as no parameter does.
  const unfolded = requested === '' ? undefined : (view.tagTypes.find((type) => type.id === requested)?.id ?? view.tagTypes[0]?.id);
  const uses = tagUses(view.alive);
  const searching = query.trim() !== '';
  const found = searching ? searchTags(view.tags, query) : [];
  return (
    <>
      <BackBar href="/moi/groupe" label={m.group_emoji_back()} title={m.group_tags()} />
      {view.edit.online ? null : <EditOffline />}
      {view.tagTypes.length === 0 ? (
        <p className={layout.muted}>{m.group_tags_no_type()}</p>
      ) : (
        <>
          <div className={`${picker.search ?? ''} ${styles.search ?? ''}`}>
            <SearchIcon />
            <label className={layout.visuallyHidden} htmlFor={searchId}>
              {m.group_tags_search()}
            </label>
            <input
              id={searchId}
              className={picker.searchInput}
              type="search"
              autoComplete="off"
              placeholder={m.group_tags_search()}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          </div>
          <div className={styles.types}>
            {searching ? (
              <Found view={view} found={found} uses={uses} query={query.trim()} />
            ) : (
              view.tagTypes.map((type) => (
                <TypeSection
                  key={type.id}
                  view={view}
                  type={type}
                  uses={uses}
                  unfolded={type.id === unfolded}
                  onToggle={() => {
                    navigate(typeAddress(type.id === unfolded ? '' : type.id), { replace: true });
                  }}
                />
              ))
            )}
          </div>
        </>
      )}
      {searching ? null : <AddType view={view} />}
    </>
  );
}

/** « Ajouter un type », which opens the settings of a new type; greyed without network, or once the group has as many types as it may. */
function AddType({ view }: { readonly view: GroupView }) {
  const [, navigate] = useLocation();
  const full = view.tagTypes.length >= MAX_TAG_TYPES;
  return (
    <>
      <button
        className={styles.addType}
        type="button"
        disabled={!view.edit.online || full}
        onClick={() => {
          navigate(NEW_TYPE);
        }}
      >
        <PlusIcon />
        {m.tag_type_add()}
      </button>
      {full ? <p className={layout.muted}>{tagErrorMessage('too_many_tag_types')}</p> : null}
    </>
  );
}

/** A type's section: its head, which folds or unfolds it, then, unfolded, its tags, the way to add one and its archived tags. */
function TypeSection({
  view,
  type,
  uses,
  unfolded,
  onToggle,
}: {
  readonly view: GroupView;
  readonly type: TagType;
  readonly uses: TagUses;
  readonly unfolded: boolean;
  readonly onToggle: () => void;
}) {
  const body = useId();
  const [archivedShown, setArchivedShown] = useState(false);
  const live = liveTagsOf(view.tags, type.id);
  const archived = archivedTagsOf(view.tags, type.id);
  return (
    <section className={`${tagColors} ${styles.type ?? ''}`} style={tagStyle(type.hue)}>
      <div className={styles.headRow}>
        <h2 className={styles.head}>
          <button className={styles.toggle} type="button" aria-expanded={unfolded} aria-controls={unfolded ? body : undefined} onClick={onToggle}>
            <span className={styles.title}>
              <TagTypeName name={type.name} hue={type.hue} />{' '}
              <span className={styles.count}>{m.group_tags_type_count({ count: String(live.length) })}</span>
            </span>
            <FoldIcon unfolded={unfolded} />
          </button>
        </h2>
        <Link className={styles.settingsLink} href={typeSettingsAddress(type)} aria-label={m.tag_type_settings({ name: type.name })}>
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </Link>
      </div>
      {unfolded ? (
        <div id={body}>
          <TagLines tags={live} uses={uses} />
          <AddTag view={view} type={type} />
          {archived.length === 0 ? null : (
            <>
              <button
                className={styles.archivedToggle}
                type="button"
                aria-expanded={archivedShown}
                onClick={() => {
                  setArchivedShown(!archivedShown);
                }}
              >
                <ArchiveIcon className={styles.archivedIcon} />
                <span className={styles.archivedLabel}>{m.group_tags_archived({ count: String(archived.length) })}</span>
                <FoldIcon unfolded={archivedShown} />
              </button>
              {archivedShown ? <TagLines tags={archived} uses={uses} /> : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Tags as lines, each its whole name and how it is used, an archived one marked, leading to the tag. */
function TagLines({ tags, uses }: { readonly tags: readonly Tag[]; readonly uses: TagUses }) {
  if (tags.length === 0) {
    return null;
  }
  return (
    <ul className={styles.lines}>
      {tags.map((tag) => (
        <li key={tag.id}>
          <Link className={styles.line} href={`${TAGS_LIST}/${encodeURIComponent(tag.id)}`}>
            <span className={styles.name}>{tag.name}</span>
            <span className={styles.use}>{describeUse(uses, tag)}</span>
            <Chevron />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** What a search found, under each type in their order, in the order of their names; a type without a tag found is left out. */
function Found({
  view,
  found,
  uses,
  query,
}: {
  readonly view: GroupView;
  readonly found: readonly Tag[];
  readonly uses: TagUses;
  readonly query: string;
}) {
  const sections = view.tagTypes
    .map((type) => ({ type, tags: byName(found.filter((tag) => tag.type === type.id)) }))
    .filter((section) => section.tags.length > 0);
  if (sections.length === 0) {
    return <p className={layout.muted}>{m.group_tags_none_found({ query })}</p>;
  }
  return sections.map(({ type, tags }) => (
    <section key={type.id} className={`${tagColors} ${styles.type ?? ''}`} style={tagStyle(type.hue)} aria-label={type.name}>
      <h2 className={`${styles.head ?? ''} ${styles.foundHead ?? ''}`}>
        <TagTypeName name={type.name} hue={type.hue} />
      </h2>
      <TagLines tags={tags} uses={uses} />
    </section>
  ));
}

/**
 * « Ajouter une étiquette » in a type, which opens a field in place for its name alone; greyed without network (decision `docs/decisions/etiquettes.md`, point 18). Escape or « Annuler » close it, and it closes once the tag is created.
 */
function AddTag({ view, type }: { readonly view: GroupView; readonly type: TagType }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // Set when the field closes: the button that comes back takes the focus, which would otherwise fall to the page.
  const refocus = useRef(false);
  useEffect(() => {
    if (!open && refocus.current) {
      refocus.current = false;
      opener.current?.focus();
    }
  }, [open]);
  if (!open) {
    return (
      <button
        ref={opener}
        className={styles.add}
        type="button"
        disabled={!view.edit.online}
        aria-label={m.group_tags_add_in({ type: type.name })}
        onClick={() => {
          setOpen(true);
        }}
      >
        <PlusIcon />
        {m.group_tags_add()}
      </button>
    );
  }
  return (
    <AddTagField
      view={view}
      type={type.id}
      onClose={() => {
        refocus.current = true;
        setOpen(false);
      }}
    />
  );
}

/** The field of a new tag, its id drawn when it opens (`useCreateTag`). */
function AddTagField({ view, type, onClose }: { readonly view: GroupView; readonly type: TagTypeId; readonly onClose: () => void }) {
  const creation = useCreateTag(view, type);
  const errorId = useId();
  return (
    <form
      className={styles.addForm}
      onSubmit={(event) => {
        event.preventDefault();
        void creation.submit().then((created) => {
          if (created !== undefined) {
            onClose();
          }
        });
      }}
    >
      <div className={styles.addRow}>
        <input
          className={styles.addInput}
          type="text"
          enterKeyHint="done"
          autoComplete="off"
          maxLength={MAX_TAG_NAME_LENGTH}
          // Opened by a touch of « Ajouter une étiquette », to type at once.
          autoFocus
          aria-label={m.group_tags_new_name()}
          placeholder={m.group_tags_new_name()}
          aria-invalid={creation.error === undefined ? undefined : true}
          aria-describedby={creation.error === undefined ? undefined : errorId}
          value={creation.name}
          onChange={(event) => {
            creation.setName(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              onClose();
            }
          }}
        />
        <button className={styles.addSubmit} type="submit" disabled={creation.blocked} aria-busy={creation.busy}>
          {creation.busy ? m.edit_sending() : m.group_tags_add_submit()}
        </button>
        <button className={styles.addCancel} type="button" aria-label={m.group_tags_add_cancel()} onClick={onClose}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      {creation.error === undefined ? null : (
        <p id={errorId} className={styles.addError} role="alert">
          {creation.error}
        </p>
      )}
    </form>
  );
}

function FoldIcon({ unfolded }: { readonly unfolded: boolean }) {
  return (
    <svg
      className={styles.fold}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={unfolded ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg className={styles.plus} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
