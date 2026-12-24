import type { Tag, TagId, TagType, TagTypeId } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import { keptOrder, sheetOrder, sheetSearch, type TagChoices, type TagSlot, type TagSlotSources, touchTag } from '../model/tagForm.ts';
import { nameTakenBy, type TagUses, tagUses } from '../model/tags.ts';
import sheet from '../styles/sheet.module.css';
import picker from './EmojiPicker.module.css';
import { SearchIcon } from './EmojiPicker.tsx';
import layout from './Layout.module.css';
import form from './OperationForm.module.css';
import { TagChip, type TagChipState, tagColors, tagStyle, TagTypeName } from './TagChip.tsx';
import styles from './TagSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useCreateTag } from './useCreateTag.ts';
import type { GroupView } from './view.ts';

interface TagSheetProps {
  readonly view: GroupView;
  readonly sources: TagSlotSources;
  /** What each type shows on the form. */
  readonly slots: readonly TagSlot[];
  readonly choices: TagChoices | undefined;
  readonly onChoices: (choices: TagChoices) => void;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * The tags of the group to put on the expense, from « + » (decision `docs/decisions/etiquettes.md`, point 12): a section per type, one tag of each;
 * a touch applies at once, as on the form, another tag of a type taking the place of the one it shows. « OK », Escape or the backdrop close it.
 * Each section keeps the order it opened with, so that a touch never moves a tag under the finger. A search finds archived tags too, marked, and
 * offers to create a tag of that name in each type that has none, online only; the tag created, or found under that name once the group is read
 * again (another phone made it first), is chosen and the search emptied. A native modal dialog opened as it mounts, outside the form.
 */
export function TagSheet({ view, sources, slots, choices, onChoices, onClosed }: TagSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const uses = tagUses(view.alive);
  const suggestionOf = (type: TagTypeId) => sources.suggestions.find((suggestion) => suggestion.type === type)?.tag;
  const orderOf = (type: TagTypeId) =>
    sheetOrder(
      type,
      sources.tags,
      slots.find((slot) => slot.type.id === type),
      suggestionOf(type),
      uses,
    );
  const [opened] = useState(() => new Map<TagTypeId, readonly TagId[]>(sources.tagTypes.map(({ id }) => [id, orderOf(id).map((tag) => tag.id)])));
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  // The last creation tried from the search, whatever its answer: once the group shows it (by its id once created, else by its name, made by
  // another phone or by a try whose answer was lost), it is chosen.
  const [tried, setTried] = useState<Tried>();
  // Bumped by each change of the search or touch of a tag: a creation answered after one leaves alone what was done meanwhile.
  const gestures = useRef(0);
  const made =
    tried === undefined
      ? undefined
      : tried.id === undefined
        ? nameTakenBy(sources.tags, tried.type, tried.name)
        : sources.tags.find((tag) => tag.id === tried.id && tag.type === tried.type);
  const madeChosen = made !== undefined && choices?.[made.type] === made.id;
  // Chosen: the search is done.
  if (madeChosen) {
    setTried(undefined);
    setQuery('');
  }
  const searching = query.trim() !== '';
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (made !== undefined && !madeChosen) {
      onChoices({ ...choices, [made.type]: made.id });
      search.current?.focus();
    }
  }, [made, madeChosen, choices, onChoices]);
  const stateOf = (tag: Tag): TagChipState => {
    const slot = slots.find((candidate) => candidate.type.id === tag.type);
    return slot?.tag.id === tag.id ? slot.state : suggestionOf(tag.type) === tag.id ? 'suggested' : 'plain';
  };
  const close = () => {
    dialog.current?.close();
  };
  return createPortal(
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={titleId} className={sheet.sheetTitle}>
            {m.form_tags()}
          </h2>
          <button className={form.sheetDone} type="button" onClick={close}>
            {m.form_payer_done()}
          </button>
        </div>
        <div className={picker.search}>
          <SearchIcon />
          <label className={layout.visuallyHidden} htmlFor={`${titleId}-search`}>
            {m.form_tags_search()}
          </label>
          <input
            ref={search}
            id={`${titleId}-search`}
            className={picker.searchInput}
            type="search"
            autoComplete="off"
            enterKeyHint="search"
            placeholder={m.form_tags_search()}
            value={query}
            onChange={(event) => {
              gestures.current += 1;
              setQuery(event.target.value);
              setTried(undefined);
            }}
          />
        </div>
        {searching ? (
          <Searched
            view={view}
            sources={sources}
            query={query}
            stateOf={stateOf}
            typeGone={tried !== undefined && !sources.tagTypes.some((type) => type.id === tried.type)}
            uses={uses}
            onTouch={(tag) => {
              gestures.current += 1;
              setTried(undefined);
              onChoices(touchTag(choices, slots, tag));
            }}
            onTry={() => {
              const at = gestures.current;
              return (answered) => {
                if (gestures.current === at) {
                  setTried(answered);
                }
              };
            }}
          />
        ) : (
          sources.tagTypes.map((type, index) => {
            const tags = keptOrder(opened.get(type.id) ?? [], orderOf(type.id), sources.tags);
            const headId = `${titleId}-${String(index)}`;
            return (
              <section key={type.id} className={styles.type} aria-labelledby={headId}>
                <h3 id={headId} className={styles.head}>
                  <TagTypeName name={type.name} hue={type.hue} />
                  <span className={styles.one}>{m.form_tags_one()}</span>
                </h3>
                {tags.length === 0 ? (
                  <p className={styles.none}>{m.form_tags_none()}</p>
                ) : (
                  <div className={styles.tags}>
                    {tags.map((tag) => (
                      <TagChip
                        key={tag.id}
                        name={tag.name}
                        hue={type.hue}
                        state={stateOf(tag)}
                        archived={tag.archived}
                        onClick={() => {
                          onChoices(touchTag(choices, slots, tag));
                        }}
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
    </dialog>,
    document.body,
  );
}

/** A creation tried from the search: the type and the name sent, and the id of the tag once created. */
interface Tried {
  readonly type: TagTypeId;
  readonly name: string;
  readonly id: TagId | undefined;
}

/**
 * The search of the sheet: the tags found under their type, archived ones marked, then « Créer « Lac » dans <type> » for each type without that
 * name, greyed without network; a type deleted by another phone under a creation is said once the group is read again.
 */
function Searched({
  view,
  sources,
  query,
  stateOf,
  typeGone,
  uses,
  onTouch,
  onTry,
}: {
  readonly view: GroupView;
  readonly sources: TagSlotSources;
  readonly query: string;
  readonly stateOf: (tag: Tag) => TagChipState;
  readonly typeGone: boolean;
  readonly uses: TagUses;
  readonly onTouch: (tag: Tag) => void;
  /** Called as a creation is sent; gives what to call once it is answered. */
  readonly onTry: () => (tried: Tried) => void;
}) {
  const { found, name, creatable } = sheetSearch(sources, query, uses);
  return (
    <>
      {found.map(({ type, tags }) => (
        <section key={type.id} className={styles.type} aria-label={type.name}>
          <h3 className={styles.head}>
            <TagTypeName name={type.name} hue={type.hue} />
          </h3>
          <div className={styles.tags}>
            {tags.map((tag) => (
              <TagChip
                key={tag.id}
                name={tag.name}
                hue={type.hue}
                state={stateOf(tag)}
                archived={tag.archived}
                onClick={() => {
                  onTouch(tag);
                }}
              />
            ))}
          </div>
        </section>
      ))}
      {view.edit.online || creatable.length === 0 ? null : (
        <p className={styles.offline} role="status">
          {m.form_tags_create_offline()}
        </p>
      )}
      {creatable.length === 0 ? null : (
        <ul className={styles.create}>
          {creatable.map((type) => (
            <CreateLine
              key={type.id}
              view={view}
              type={type}
              name={name}
              onTry={() => {
                const answered = onTry();
                return (id) => {
                  answered({ type: type.id, name, id });
                };
              }}
            />
          ))}
        </ul>
      )}
      {typeGone ? (
        <p className={styles.error} role="alert">
          {m.error_tag_type_unavailable()}
        </p>
      ) : null}
    </>
  );
}

/** « Créer « Lac » dans Catégorie »: the name searched, created in a type by `useCreateTag`, why it did not go said under it. */
function CreateLine({
  view,
  type,
  name,
  onTry,
}: {
  readonly view: GroupView;
  readonly type: TagType;
  readonly name: string;
  readonly onTry: () => (created: TagId | undefined) => void;
}) {
  const creation = useCreateTag(view, type.id);
  // The search is the field of the creation, which keeps for each name the id it was first sent with.
  if (creation.name !== name) {
    creation.setName(name);
  }
  const errorId = useId();
  return (
    <li>
      <button
        className={styles.createButton}
        type="button"
        disabled={creation.blocked}
        aria-busy={creation.busy}
        aria-describedby={creation.error === undefined ? undefined : errorId}
        onClick={() => {
          void creation.submit().then(onTry());
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        <span>
          {m.form_tags_create({ name })}{' '}
          <span className={`${tagColors} ${styles.createType ?? ''}`} style={tagStyle(type.hue)}>
            {type.name}
          </span>
        </span>
      </button>
      {creation.error === undefined ? null : (
        <p id={errorId} className={styles.error} role="alert">
          {creation.error}
        </p>
      )}
    </li>
  );
}
