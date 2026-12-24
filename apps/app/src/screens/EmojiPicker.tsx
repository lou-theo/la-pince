import { type Emoji, type EmojiCatalog, emojiKey, type SuggestionSources } from '@la-pince/core';
import { type ReactNode, type RefObject, useId, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { emojiName, type EmojiRow, isSearch, type PickerSection, pickerSections } from '../model/emojiPicker.ts';
import sheet from '../styles/sheet.module.css';
import { EmojiGlyph, type EmojiView } from './EmojiGlyph.tsx';
import styles from './EmojiPicker.module.css';
import layout from './Layout.module.css';
import { CheckIcon } from './MemberGrid.tsx';
import { useBackdropClose } from './useBackdropClose.ts';

interface EmojiChoiceProps {
  readonly view: EmojiView;
  readonly title: string;
  readonly row: EmojiRow;
  readonly sources: SuggestionSources;
  /** The catalog could not be read: the sheet says so instead of loading. */
  readonly loadFailed: boolean;
  readonly onRetry: () => void;
  readonly onChoose: (emoji: Emoji) => void;
}

/**
 * The emoji of an expense (decision `docs/decisions/emoji.md`, points 3 and 4): a row of emoji under the title, the one saved ticked,
 * and a button that opens the picker, a sheet of every emoji section after section with a search at the top.
 */
export function EmojiChoice({ view, title, row, sources, loadFailed, onRetry, onChoose }: EmojiChoiceProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const name = (emoji: Emoji) => emojiName(emoji, view.groupEmoji, sources.catalog);
  const selectedKey = row.selected === undefined ? undefined : emojiKey(row.selected);
  return (
    <>
      <div
        className={`${styles.row ?? ''} ${row.faded ? (styles.faded ?? '') : ''}`}
        role="group"
        aria-label={m.emoji_row()}
        // Suggestions may still change: the catalog of Unicode's emoji is loading.
        aria-busy={sources.catalog === undefined && !loadFailed}
      >
        {row.emoji.map((emoji) => (
          <button
            key={emojiKey(emoji)}
            className={styles.choice}
            type="button"
            aria-label={name(emoji)}
            aria-pressed={emojiKey(emoji) === selectedKey}
            onClick={() => {
              onChoose(emoji);
            }}
          >
            <Chosen chosen={emojiKey(emoji) === selectedKey}>
              <EmojiGlyph emoji={emoji} view={view} />
            </Chosen>
          </button>
        ))}
        <button
          ref={opener}
          className={styles.more}
          type="button"
          aria-label={m.emoji_more()}
          aria-haspopup="dialog"
          onClick={() => {
            setOpen(true);
            dialog.current?.showModal();
            if (loadFailed) {
              onRetry();
            }
          }}
        >
          <MoreIcon />
        </button>
      </div>
      <EmojiSheet
        dialog={dialog}
        open={open}
        onClosed={() => {
          setOpen(false);
          // Browsers give the focus back to the button by themselves; a test environment may not.
          opener.current?.focus();
        }}
        view={view}
        title={title}
        sources={sources}
        loadFailed={loadFailed}
        onRetry={onRetry}
        selected={row.selected}
        onPick={(emoji) => {
          onChoose(emoji);
          dialog.current?.close();
        }}
      />
    </>
  );
}

/** An emoji to touch, ticked once chosen. */
function Chosen({ chosen, children }: { readonly chosen: boolean; readonly children: ReactNode }) {
  return chosen ? (
    <span className={styles.chosen}>
      {children}
      <CheckIcon />
    </span>
  ) : (
    children
  );
}

interface EmojiSheetProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  /** The sheet's content is built only while it is open: a thousand emoji would slow down every form. */
  readonly open: boolean;
  readonly onClosed: () => void;
  readonly view: EmojiView;
  /** What the first section suggests for, « Pour « title » »: the expense's title; none for the icon of the group, whose name the engine, made for
   * expense titles, reads badly (« Groupe » finds the blood types). */
  readonly title?: string;
  readonly sources: SuggestionSources;
  readonly loadFailed: boolean;
  readonly onRetry: () => void;
  readonly selected: Emoji | undefined;
  readonly onPick: (emoji: Emoji) => void;
  /** A first choice of no emoji at all, by its label (« Aucune icône »), above the sections. */
  readonly none?: { readonly label: string; readonly onPick: () => void };
  /** An emoji the sheet must not offer (an emoji of the group that another one replaces). */
  readonly excluded?: Emoji;
}

/**
 * The picker, a sheet from the bottom over a screen, a native modal dialog: a touch on an emoji chooses it, `onPick` closing the sheet when it
 * should. Opened by the form's row (`EmojiChoice`), or alone from a line of a screen (the icon of the group).
 */
export function EmojiSheet({ dialog, open, onClosed, ...content }: EmojiSheetProps): ReactNode {
  const backdrop = useBackdropClose(dialog);
  return (
    <dialog ref={dialog} className={`${sheet.sheet ?? ''} ${styles.sheet ?? ''}`} aria-label={m.emoji_sheet()} onClose={onClosed} {...backdrop}>
      {open ? <SheetContent {...content} /> : null}
    </dialog>
  );
}

function SheetContent({
  view,
  title = '',
  sources,
  loadFailed,
  onRetry,
  selected,
  onPick,
  none,
  excluded,
}: Omit<EmojiSheetProps, 'dialog' | 'open' | 'onClosed'>) {
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const sectionId = useId();
  const sections = pickerSections(title, query, sources, excluded);
  const searching = isSearch(query);
  const [current, setCurrent] = useState(0);
  const { catalog } = sources;
  const name = (emoji: Emoji) => emojiName(emoji, view.groupEmoji, catalog);
  const selectedKey = selected === undefined ? undefined : emojiKey(selected);
  const idOf = (index: number) => `${sectionId}-${String(index)}`;
  // People have no button of their own: the smileys' one, just before, shows while they are in view.
  const shownSection = sections[current];
  const currentButton = shownSection?.kind === 'standard' && shownSection.section === 1 ? current - 1 : current;
  return (
    <div className={styles.sheetContent}>
      <span className={sheet.handle} aria-hidden="true" />
      <div className={styles.search}>
        <SearchIcon />
        <label className={layout.visuallyHidden} htmlFor={searchId}>
          {m.emoji_search()}
        </label>
        <input
          ref={search}
          id={searchId}
          className={styles.searchInput}
          type="search"
          autoComplete="off"
          placeholder={m.emoji_search()}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            list.current?.scrollTo({ top: 0 });
          }}
          onKeyDown={(event) => {
            // The sheet sits inside the expense's form: Enter in its field would save the expense.
            if (event.key === 'Enter') {
              event.preventDefault();
            }
          }}
        />
        {query === '' ? null : (
          <button
            className={styles.clear}
            type="button"
            aria-label={m.emoji_search_clear()}
            onClick={() => {
              setQuery('');
              list.current?.scrollTo({ top: 0 });
              // The button goes away: the focus goes back to the field.
              search.current?.focus();
            }}
          >
            <ClearIcon />
          </button>
        )}
      </div>
      <div
        ref={list}
        className={styles.list}
        // The sections of Unicode are still to come: the catalog is loading.
        aria-busy={catalog === undefined && !loadFailed}
        onScroll={(event) => {
          // The section whose heading went past the top of the list, which the bar below shows.
          const top = event.currentTarget.scrollTop + 8;
          const headings = [...event.currentTarget.querySelectorAll<HTMLElement>('section')];
          setCurrent(
            Math.max(
              0,
              headings.findLastIndex((section) => section.offsetTop - event.currentTarget.offsetTop <= top),
            ),
          );
        }}
      >
        {none === undefined || searching ? null : (
          <button className={styles.none} type="button" onClick={none.onPick}>
            <NoneIcon />
            {none.label}
          </button>
        )}
        {sections.map((section, index) => (
          <section key={sectionKey(section)} id={idOf(index)} className={styles.section} aria-labelledby={`${idOf(index)}-title`}>
            <h3 id={`${idOf(index)}-title`} className={styles.sectionTitle}>
              {sectionLabel(section, title, catalog)}
            </h3>
            <div className={styles.grid}>
              {section.emoji.map((emoji) => (
                <button
                  key={emojiKey(emoji)}
                  className={styles.pick}
                  type="button"
                  aria-label={name(emoji)}
                  aria-pressed={emojiKey(emoji) === selectedKey}
                  onClick={() => {
                    onPick(emoji);
                  }}
                >
                  <Chosen chosen={emojiKey(emoji) === selectedKey}>
                    <EmojiGlyph emoji={emoji} view={view} />
                  </Chosen>
                </button>
              ))}
            </div>
          </section>
        ))}
        {searching && catalog !== undefined && sections.length === 0 ? (
          <p className={styles.empty}>{m.emoji_none_found({ query: query.trim() })}</p>
        ) : null}
        {catalog !== undefined ? null : loadFailed ? (
          <div className={styles.empty} role="alert">
            <p>{m.emoji_load_failed()}</p>
            <button className={layout.link} type="button" onClick={onRetry}>
              {m.group_retry()}
            </button>
          </div>
        ) : (
          <p className={styles.empty} role="status">
            {m.emoji_loading()}
          </p>
        )}
      </div>
      {searching ? null : (
        <nav className={styles.nav} aria-label={m.emoji_sections()}>
          {sections.map((section, index) => {
            const icon = sectionIcon(section);
            return icon === undefined ? null : (
              <button
                key={sectionKey(section)}
                className={styles.navButton}
                type="button"
                aria-label={sectionLabel(section, title, catalog)}
                aria-current={index === currentButton}
                onClick={() => {
                  document.getElementById(idOf(index))?.scrollIntoView({ block: 'start' });
                  setCurrent(index);
                }}
              >
                {icon}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

const sectionKey = (section: PickerSection) => (section.kind === 'standard' ? `standard-${String(section.section)}` : section.kind);

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);

function sectionLabel(section: PickerSection, title: string, catalog: EmojiCatalog | undefined): string {
  switch (section.kind) {
    case 'title':
      return m.emoji_for_title({ title: title.trim() });
    case 'frequent':
      return m.emoji_frequent();
    case 'group':
    case 'foundGroup':
      return m.emoji_group();
    case 'found':
      return m.emoji_found();
    case 'standard':
      return capitalized(catalog?.sections[section.section]?.fr ?? '');
  }
}

/** Line drawings of the bar under the list, after the sections of emojibase; people share the smileys' button, as on a phone's keyboard. */
const SECTION_PATHS: Readonly<Record<string, ReactNode>> = {
  title: <path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z" />,
  frequent: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  group: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M15.5 14.2c3 .2 5.5 2.6 5.5 5.8" />
    </>
  ),
  'standard-0': (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5c1 1.3 2.2 2 3.5 2s2.5-.7 3.5-2M9 9.5h.01M15 9.5h.01" />
    </>
  ),
  'standard-3': <path d="M5 19c0-8 6-14 15-14 0 9-6 14-15 14zM5 19l8-8" />,
  'standard-4': <path d="M5 8h12v5a6 6 0 0 1-12 0zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v2M11 3v2M14 3v2" />,
  'standard-5': <path d="M3 13l7-2 4-7h2l-2 7 5 1 2-2h1l-1 4 1 4h-1l-2-2-5 1 2 7h-2l-4-7-7-2z" />,
  'standard-6': (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
    </>
  ),
  'standard-7': <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z" />,
  'standard-8': <path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18" />,
  'standard-9': <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
};

function sectionIcon(section: PickerSection): ReactNode {
  const paths = SECTION_PATHS[sectionKey(section)];
  return paths === undefined ? undefined : <LineIcon>{paths}</LineIcon>;
}

function LineIcon({ children }: { readonly children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 11.5A8.5 8.5 0 1 1 13 3.1" />
      <path d="M8.5 14.5c1 1.3 2.2 2 3.5 2s2.5-.7 3.5-2M9 9.5h.01M15 9.5h.01M19 2v6M16 5h6" />
    </svg>
  );
}

export function SearchIcon(): ReactNode {
  return (
    <LineIcon>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </LineIcon>
  );
}

function NoneIcon() {
  return (
    <LineIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 18.4L18.4 5.6" />
    </LineIcon>
  );
}

function ClearIcon() {
  return (
    <LineIcon>
      <path d="M6 6l12 12M18 6L6 18" />
    </LineIcon>
  );
}
