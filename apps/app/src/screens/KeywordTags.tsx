import { MAX_EMOJI_KEYWORDS } from '@la-pince/core';
import { type ReactNode, useId } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { addKeyword } from '../model/groupEmoji.ts';
import { CloseIcon } from './FormFrame.tsx';
import styles from './KeywordTags.module.css';

interface KeywordTagsProps {
  readonly keywords: readonly string[];
  readonly onChange: (keywords: readonly string[]) => void;
  /** The keyword being typed, held by the screen so that one typed and not yet added still goes with a save (`addKeyword`). */
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly disabled?: boolean;
  /** Whether a change is being saved, whose answer renders the tags again (`aria-busy`, which tests wait for before typing). */
  readonly busy?: boolean;
}

/**
 * The keywords of an emoji of the group as tags (decision `docs/decisions/emoji.md`, point 11): each with a cross that takes it away, then a field
 * where Enter or a comma adds the keyword typed, never a text split at its commas.
 */
export function KeywordTags({ keywords, onChange, draft, onDraft, disabled = false, busy = false }: KeywordTagsProps): ReactNode {
  const labelId = useId();
  const hintId = useId();
  const add = () => {
    onChange(addKeyword(keywords, draft));
    onDraft('');
  };
  return (
    <div className={styles.field}>
      <span id={labelId} className={styles.label}>
        {m.emoji_keywords()}
      </span>
      <div className={styles.box} role="group" aria-labelledby={labelId} aria-describedby={hintId} aria-busy={busy}>
        {keywords.map((keyword) => (
          <span key={keyword} className={styles.tag}>
            {keyword}
            <button
              className={styles.remove}
              type="button"
              aria-label={m.emoji_keyword_remove({ keyword })}
              disabled={disabled}
              onClick={() => {
                onChange(keywords.filter((kept) => kept !== keyword));
              }}
            >
              <CloseIcon />
            </button>
          </span>
        ))}
        {keywords.length < MAX_EMOJI_KEYWORDS ? (
          <input
            className={styles.input}
            type="text"
            aria-label={m.emoji_keyword_add()}
            placeholder={m.emoji_keyword_add()}
            value={draft}
            autoComplete="off"
            enterKeyHint="done"
            disabled={disabled}
            onChange={(event) => {
              // A comma ends the keyword before it, what follows staying typed: a text pasted with commas gives its keywords.
              const parts = event.target.value.split(',');
              const typed = parts.pop() ?? '';
              if (parts.length > 0) {
                onChange(parts.reduce(addKeyword, keywords));
              }
              onDraft(typed);
            }}
            onKeyDown={(event) => {
              // In the form of the screen, Enter would save it.
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
        ) : null}
      </div>
      <p id={hintId} className={styles.hint}>
        {m.emoji_keywords_hint()}
      </p>
    </div>
  );
}
