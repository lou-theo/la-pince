import { type ReactNode, type RefObject, useState } from 'react';

import { tagErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import type { TagError } from '../sync/client.ts';
import emoji from './GroupEmoji.module.css';
import layout from './Layout.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import type { TagResult } from './view.ts';

/**
 * The question asked before deleting a tag or a type of the group (decision `docs/decisions/etiquettes.md`, point 6), a modal dialog: its title,
 * what the deletion takes away (`children`, rendered while it is open), then the deletion and « Annuler ». Kept open while the deletion is sent, its
 * refusal said in it.
 */
export function DeleteQuestion({
  dialog,
  open,
  title,
  submit,
  online,
  onClosed,
  onDelete,
  onDismissed,
  children,
}: {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly open: boolean;
  readonly title: string;
  /** The words of the deletion: « Supprimer », « Supprimer le type ». */
  readonly submit: string;
  readonly online: boolean;
  readonly onClosed: () => void;
  readonly onDelete: () => Promise<TagResult>;
  /** The deletion given up: the question closed without one on its way, or closed while it was sent and the deletion did not go. */
  readonly onDismissed: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const backdrop = useBackdropClose(dialog);
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TagError>();
  const remove = async () => {
    if (busy || !online) {
      return;
    }
    setBusy(true);
    setError(undefined);
    const result = await onDelete();
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    // A browser may close the question while it is sent (a second Escape): a refusal kept in it would show at its next opening.
    if (!result.ok && dialog.current?.open === true) {
      setError(result.error);
    } else if (!result.ok) {
      onDismissed();
    }
  };
  return (
    <dialog
      ref={dialog}
      className={emoji.confirm}
      aria-label={title}
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
        }
      }}
      onClose={() => {
        setError(undefined);
        if (!busy) {
          onDismissed();
        }
        onClosed();
      }}
      onPointerDown={backdrop.onPointerDown}
      onClick={(event) => {
        if (!busy) {
          backdrop.onClick(event);
        }
      }}
    >
      {open ? (
        <div className={emoji.confirmContent}>
          <h2 className={emoji.confirmTitle}>{title}</h2>
          {children}
          {error === undefined ? null : (
            <p className={emoji.error} role="alert">
              {tagErrorMessage(error)}
            </p>
          )}
          <div className={emoji.confirmActions}>
            <button
              className={`${layout.button ?? ''} ${emoji.deleteButton ?? ''}`}
              type="button"
              aria-disabled={busy || !online}
              onClick={() => void remove()}
            >
              {busy ? m.edit_sending() : submit}
            </button>
            <button
              className={emoji.cancelButton}
              type="button"
              disabled={busy}
              onClick={() => {
                dialog.current?.close();
              }}
            >
              {m.group_tag_delete_cancel()}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
