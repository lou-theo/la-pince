import { type Emoji, emojiKey, type GroupEmoji, type SuggestionSources } from '@la-pince/core';
import { type ReactNode, type RefObject, useId, useMemo, useRef, useState } from 'react';

import { emojiErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { emojiName, historyOf } from '../model/emojiPicker.ts';
import { type EmojiUse, replacementChoices } from '../model/groupEmoji.ts';
import type { EmojiError } from '../sync/client.ts';
import { EmojiGlyph } from './EmojiGlyph.tsx';
import { EmojiSheet, SearchIcon } from './EmojiPicker.tsx';
import styles from './GroupEmoji.module.css';
import layout from './Layout.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useEmojiCatalog } from './useEmojiCatalog.ts';
import { useMounted } from './useMounted.ts';
import type { EmojiResult, GroupView } from './view.ts';

interface GroupEmojiDeleteProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  /** The content is built only while it is open, so that each opening starts with nothing chosen. */
  readonly open: boolean;
  readonly onClosed: () => void;
  readonly view: GroupView;
  readonly emoji: GroupEmoji;
  readonly use: EmojiUse;
  /** Sends the deletion, `null` for no replacement; the screen leaves once it is done. */
  readonly onDelete: (replacement: Emoji | null) => Promise<EmojiResult>;
}

/**
 * The question asked before deleting an emoji of the group (decision `docs/decisions/emoji.md`, points 14 and 20), a modal dialog: a mere
 * confirmation for an emoji neither an expense nor the icon uses; otherwise, what they will show in its place, chosen among the emoji its name and
 * keywords suggest and those the group uses most, from the whole picker, or none, nothing chosen beforehand, « Supprimer » greyed until a choice.
 */
export function GroupEmojiDelete({ dialog, open, onClosed, ...content }: GroupEmojiDeleteProps): ReactNode {
  const backdrop = useBackdropClose(dialog);
  // Kept open while the deletion is sent, so that its refusal is said where it was asked.
  const [busy, setBusy] = useState(false);
  return (
    <dialog
      ref={dialog}
      className={styles.confirm}
      aria-label={m.emoji_delete_title({ name: content.emoji.name })}
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
        }
      }}
      onClose={(event) => {
        // The picker opened from this dialog closes within it: its close is its own.
        if (event.target === event.currentTarget) {
          onClosed();
        }
      }}
      onPointerDown={backdrop.onPointerDown}
      onClick={(event) => {
        if (!busy) {
          backdrop.onClick(event);
        }
      }}
    >
      {open ? (
        <DeleteContent
          {...content}
          busy={busy}
          setBusy={setBusy}
          close={() => {
            dialog.current?.close();
          }}
        />
      ) : null}
    </dialog>
  );
}

function DeleteContent({
  view,
  emoji,
  use,
  onDelete,
  busy,
  setBusy,
  close,
}: Omit<GroupEmojiDeleteProps, 'dialog' | 'open' | 'onClosed'> & {
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
  readonly close: () => void;
}) {
  const used = use.expenses > 0 || use.icon;
  const sheet = useRef<HTMLDialogElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const hintId = useId();
  const mounted = useMounted();
  const [searching, setSearching] = useState(false);
  // `undefined`: nothing chosen yet; `null`: « Aucun emoji ».
  const [picked, setPicked] = useState<Emoji | null>();
  const [error, setError] = useState<EmojiError>();
  const catalogLoad = useEmojiCatalog(used);
  const { catalog } = catalogLoad;
  const sources = useMemo(
    (): SuggestionSources => ({ history: historyOf(view.operations), groupEmoji: view.groupEmoji, catalog }),
    [view.operations, view.groupEmoji, catalog],
  );
  // An emoji of the group picked, then deleted by another phone, is no choice any more.
  const choice =
    picked !== null && typeof picked === 'object' && !view.groupEmoji.some((other) => other.id === picked.group && other.deleted !== true)
      ? undefined
      : picked;
  const choices = useMemo(() => (used ? replacementChoices(emoji, sources, choice ?? undefined) : []), [used, emoji, sources, choice]);
  // What is sent: an emoji no longer used, by a change from another phone, is deleted for none, whatever was chosen.
  const replacement = used ? choice : null;
  const blocked = busy || !view.edit.online || replacement === undefined;
  const nameOf = (other: Emoji) => emojiName(other, view.groupEmoji, catalog);
  const remove = async () => {
    if (blocked) {
      return;
    }
    setBusy(true);
    setError(undefined);
    const result = await onDelete(replacement ?? null);
    // Held by the dialog, which outlives this content when a browser closes it anyway (a second Escape): freed in any case.
    setBusy(false);
    if (!mounted.current) {
      return;
    }
    if (!result.ok) {
      setError(result.error);
      // Deleted meanwhile: the group read again offers what is left, to choose again.
      if (result.error === 'replacement_unavailable') {
        setPicked(undefined);
      }
    }
  };
  const expenses = use.expenses === 1 ? m.group_emoji_expenses_one() : m.group_emoji_expenses({ count: String(use.expenses) });
  const question =
    use.expenses > 0 && use.icon
      ? m.emoji_delete_used_both({ expenses })
      : use.expenses === 1
        ? m.emoji_delete_used_one()
        : use.expenses > 0
          ? m.emoji_delete_used({ expenses })
          : use.icon
            ? m.emoji_delete_used_icon()
            : m.emoji_delete_unused();
  const submit =
    replacement === undefined || replacement === null
      ? m.emoji_delete_submit()
      : typeof replacement === 'string'
        ? m.emoji_delete_replace({ emoji: replacement })
        : m.emoji_delete_replace_group({ name: nameOf(replacement) });
  const selectedKey = choice === undefined || choice === null ? undefined : emojiKey(choice);
  return (
    <div className={styles.confirmContent}>
      <div className={styles.confirmHead}>
        <span className={styles.confirmImage}>
          <EmojiGlyph emoji={{ group: emoji.id }} view={view} />
        </span>
        <h2 className={styles.confirmTitle}>{m.emoji_delete_title({ name: emoji.name })}</h2>
      </div>
      <p className={styles.confirmText}>{question}</p>
      {used ? (
        <>
          {/* Busy while the catalog loads: the suggestions of Unicode arrive with it. */}
          <div className={styles.choices} role="group" aria-label={m.emoji_delete_choices()} aria-busy={catalog === undefined && !catalogLoad.failed}>
            {choices.map((offered) => (
              <button
                key={emojiKey(offered)}
                className={styles.choice}
                type="button"
                aria-label={nameOf(offered)}
                aria-pressed={emojiKey(offered) === selectedKey}
                disabled={busy}
                onClick={() => {
                  setPicked(offered);
                  setError(undefined);
                }}
              >
                <EmojiGlyph emoji={offered} view={view} />
              </button>
            ))}
            <button
              className={`${styles.choice ?? ''} ${styles.noChoice ?? ''}`}
              type="button"
              aria-pressed={choice === null}
              disabled={busy}
              onClick={() => {
                setPicked(null);
                setError(undefined);
              }}
            >
              {m.emoji_delete_none()}
            </button>
          </div>
          <button
            ref={searchButton}
            className={styles.searchLink}
            type="button"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={() => {
              setSearching(true);
              sheet.current?.showModal();
              if (catalogLoad.failed) {
                catalogLoad.retry();
              }
            }}
          >
            <SearchIcon />
            {m.emoji_delete_search()}
          </button>
          <EmojiSheet
            dialog={sheet}
            open={searching}
            onClosed={() => {
              setSearching(false);
              searchButton.current?.focus();
            }}
            view={view}
            sources={sources}
            loadFailed={catalogLoad.failed}
            onRetry={catalogLoad.retry}
            selected={choice ?? undefined}
            onPick={(chosen) => {
              setPicked(chosen);
              setError(undefined);
              sheet.current?.close();
            }}
            excluded={{ group: emoji.id }}
          />
        </>
      ) : null}
      {error === undefined ? null : (
        <p className={styles.error} role="alert">
          {emojiErrorMessage(error)}
        </p>
      )}
      <div className={styles.confirmActions}>
        <button
          className={`${layout.button ?? ''} ${styles.deleteButton ?? ''}`}
          type="button"
          aria-disabled={blocked}
          aria-describedby={replacement === undefined ? hintId : undefined}
          onClick={() => void remove()}
        >
          {busy ? m.edit_sending() : submit}
        </button>
        {replacement === undefined ? (
          <p id={hintId} className={styles.hint}>
            {m.emoji_delete_choose()}
          </p>
        ) : null}
        <button className={styles.cancelButton} type="button" disabled={busy} onClick={close}>
          {m.emoji_cancel()}
        </button>
      </div>
    </div>
  );
}
