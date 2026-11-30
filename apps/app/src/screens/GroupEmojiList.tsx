import { MAX_GROUP_EMOJI } from '@la-pince/core';
import { type ReactNode, useId, useMemo, useState } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { aliveByName, type EmojiUse, emojiUseOf, emojiUses, searchGroupEmoji } from '../model/groupEmoji.ts';
import { Chevron } from './Chevron.tsx';
import { EditOffline } from './EditOffline.tsx';
import { EmojiGlyph } from './EmojiGlyph.tsx';
import picker from './EmojiPicker.module.css';
import { SearchIcon } from './EmojiPicker.tsx';
import styles from './GroupEmoji.module.css';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import me from './Me.module.css';
import type { GroupView } from './view.ts';

/** How an emoji is used, as its line says it: « pas encore utilisé », « 3 dépenses », « icône du groupe », « 1 dépense et icône du groupe ». */
export function describeUse({ expenses, icon }: EmojiUse): string {
  if (expenses === 0) {
    return icon ? m.group_emoji_icon() : m.group_emoji_unused();
  }
  const counted = expenses === 1 ? m.group_emoji_expenses_one() : m.group_emoji_expenses({ count: String(expenses) });
  return icon ? m.group_emoji_and_icon({ expenses: counted }) : counted;
}

/**
 * The screen of the emoji of the group (decision `docs/decisions/emoji.md`, point 10), open from the tab Le groupe: a search by name or keyword,
 * then each emoji alive in the order of their names, its image, its whole name and how it is used, a touch opening it; the + of the band opens the import, greyed
 * without network and once the group holds `MAX_GROUP_EMOJI`.
 */
export function GroupEmojiList({ view }: { readonly view: GroupView }): ReactNode {
  const [query, setQuery] = useState('');
  const searchId = useId();
  const countId = useId();
  const alive = useMemo(() => aliveByName(view.groupEmoji), [view.groupEmoji]);
  const shown = useMemo(() => searchGroupEmoji(alive, query), [alive, query]);
  const uses = emojiUses(view.operations, view.groupEmoji, view.icon);
  const full = alive.length >= MAX_GROUP_EMOJI;
  const canAdd = view.edit.online && !full;
  return (
    <>
      <BackBar href="/moi/groupe" label={m.group_emoji_back()} title={m.emoji_group()}>
        {canAdd ? (
          <Link className={styles.add} href="/moi/groupe/emoji/nouveau" aria-label={m.group_emoji_add()}>
            <PlusIcon />
          </Link>
        ) : (
          <button className={styles.add} type="button" aria-label={m.group_emoji_add()} disabled>
            <PlusIcon />
          </button>
        )}
      </BackBar>
      {view.edit.online ? null : <EditOffline />}
      {full ? (
        <p className={me.offline} role="status">
          {m.group_emoji_full()}
        </p>
      ) : null}
      {alive.length === 0 ? (
        <p className={layout.muted}>{m.group_emoji_empty()}</p>
      ) : (
        <>
          <div className={`${picker.search ?? ''} ${styles.search ?? ''}`}>
            <SearchIcon />
            <label className={layout.visuallyHidden} htmlFor={searchId}>
              {m.group_emoji_search()}
            </label>
            <input
              id={searchId}
              className={picker.searchInput}
              type="search"
              autoComplete="off"
              placeholder={m.group_emoji_search()}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          </div>
          <section className={me.section} aria-labelledby={countId}>
            <h2 id={countId} className={me.sectionTitle}>
              {shown.length === 1 ? m.group_emoji_count_one() : m.group_emoji_count({ count: String(shown.length) })}
            </h2>
            {shown.length === 0 ? (
              <p className={layout.muted}>{m.emoji_none_found({ query: query.trim() })}</p>
            ) : (
              <ul className={me.card}>
                {shown.map((emoji) => (
                  <li key={emoji.id}>
                    <Link className={styles.line} href={`/moi/groupe/emoji/${encodeURIComponent(emoji.id)}`}>
                      <span className={styles.image}>
                        <EmojiGlyph emoji={{ group: emoji.id }} view={view} />
                      </span>
                      <span className={styles.text}>
                        <span className={styles.name}>{emoji.name}</span>
                        <span className={styles.use}>{describeUse(emojiUseOf(uses, emoji.id))}</span>
                      </span>
                      <Chevron />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}

function PlusIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
