import { type ReactNode, useId, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { addKeyword, type KeywordLimits } from '../model/keywords.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { CloseIcon } from './FormFrame.tsx';
import styles from './KeywordTags.module.css';
import { useMounted } from './useMounted.ts';

interface KeywordTagsProps {
  readonly keywords: readonly string[];
  readonly onChange: (keywords: readonly string[]) => void;
  /** The keyword being typed, held by the screen so that one typed and not yet added still goes with a save (`addKeyword`). */
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  /** What the keywords do, said under them: « Un titre qui les contient la propose. ». */
  readonly hint: string;
  readonly limits: KeywordLimits;
  readonly disabled?: boolean;
  /** Whether a change is being saved, whose answer renders the tags again (`aria-busy`, which tests wait for before typing). */
  readonly busy?: boolean;
}

/**
 * The keywords of an emoji or a tag of the group as tags (decision `docs/decisions/emoji.md`, point 11): each with a cross that takes it away, then
 * a field where Enter or a comma adds the keyword typed, never a text split at its commas.
 */
export function KeywordTags({ keywords, onChange, draft, onDraft, hint, limits, disabled = false, busy = false }: KeywordTagsProps): ReactNode {
  const labelId = useId();
  const hintId = useId();
  const add = () => {
    onChange(addKeyword(keywords, draft, limits));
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
        {keywords.length < limits.count ? (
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
                onChange(parts.reduce((kept, part) => addKeyword(kept, part, limits), keywords));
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
        {hint}
      </p>
    </div>
  );
}

/**
 * Keywords already saved, each one added or taken away saved at once (decision `docs/decisions/emoji.md`, point 20): one change is sent at a time,
 * the whole list each time, a change made meanwhile sending the latest list in its turn; a failure puts back the keywords the group holds, and says
 * why. Greyed without network.
 */
export function SavedKeywords<E extends string>({
  keywords,
  hint,
  limits,
  online,
  onSave,
  errorMessage,
}: {
  /** The keywords as the group holds them. */
  readonly keywords: readonly string[];
  readonly hint: string;
  readonly limits: KeywordLimits;
  readonly online: boolean;
  readonly onSave: (keywords: string[]) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: E }>;
  readonly errorMessage: (error: E) => string;
}): ReactNode {
  const mounted = useMounted();
  const [draft, setDraft] = useState('');
  // The keywords as last changed here, shown until their answer; the group's otherwise.
  const [changed, setChanged] = useState<readonly string[]>();
  const [error, setError] = useState<E>();
  const sending = useRef(Promise.resolve());
  const latest = useRef(0);
  useHoldUpdate(draft.trim() !== '' || changed !== undefined);
  const shown = changed ?? keywords;
  const save = (next: readonly string[]) => {
    // `addKeyword` gives the same list back for a keyword already there.
    if (next === shown) {
      return;
    }
    setChanged(next);
    setError(undefined);
    latest.current += 1;
    const turn = latest.current;
    sending.current = sending.current.then(async () => {
      // A change waiting when the screen is left is dropped: sent later, it would undo the keywords saved by the screen opened again meanwhile.
      const current = () => turn === latest.current && mounted.current;
      if (!current()) {
        return;
      }
      const result = await onSave([...next]);
      if (!current()) {
        return;
      }
      setChanged(undefined);
      if (!result.ok) {
        setError(result.error);
      }
    });
  };
  return (
    <div className={styles.field}>
      <KeywordTags
        keywords={shown}
        onChange={save}
        draft={draft}
        onDraft={setDraft}
        hint={hint}
        limits={limits}
        disabled={!online}
        busy={changed !== undefined}
      />
      {error === undefined ? null : (
        <p className={styles.error} role="alert">
          {m.emoji_keywords_failed({ reason: errorMessage(error) })}
        </p>
      )}
    </div>
  );
}
