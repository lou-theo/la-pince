import { type ReactNode, use, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { openNotificationDb } from '../storage/notificationDb.ts';
import { useApiClient } from '../sync/context.ts';
import { entryOf } from '../sync/groupNotifications.ts';
import { checkRemoval, removeGroup, runRemovals } from '../sync/removeGroup.ts';
import { ListFilterMemoryContext } from './listFilterMemory.ts';
import meStyles from './Me.module.css';
import styles from './RemoveGroup.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';

/**
 * What the sheet asks: the confirmation, with the entries a dead link will lose and whether the notifications stop only once the network is back;
 * or the removal refused while entries wait to be sent.
 */
type Sheet =
  { readonly kind: 'confirm'; readonly lose: number; readonly stopsLater: boolean } | { readonly kind: 'blocked'; readonly pending: number };

interface RemoveGroupProps {
  readonly token: string;
  /** Entries the screen shows waiting to be sent, which count even where the phone keeps none (storage refused). */
  readonly pending: number;
  readonly online: boolean;
}

/**
 * « Retirer ce groupe du téléphone » in « Sur ce téléphone » (decision `docs/decisions/plusieurs-groupes.md`, point h), in red, and its sheet: the
 * confirmation, or the removal refused while entries wait in the outbox, their number said; a group whose link no longer works is removed over
 * them, their loss said. Once removed, the app opens the next group, or the base page.
 */
export function RemoveGroup({ token, pending, online }: RemoveGroupProps): ReactNode {
  const client = useApiClient();
  const filters = use(ListFilterMemoryContext);
  const [, navigate] = useLocation();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const mounted = useMounted();
  const [sheet, setSheet] = useState<Sheet>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Called once the checks have answered, outside of any event: rendered at once, so that the sheet opens on what it says and not on the last one.
  const show = (next: Sheet) => {
    flushSync(() => {
      setSheet(next);
      setFailed(false);
      setBusy(false);
    });
    if (dialog.current?.open !== true) {
      dialog.current?.showModal();
    }
  };

  const ask = async () => {
    setBusy(true);
    try {
      const [check, subscribed] = await Promise.all([
        checkRemoval(token, pending),
        openNotificationDb()
          .then(async (db) => (await entryOf(db, token)) !== undefined)
          .catch(() => false),
      ]);
      if (!mounted.current) {
        return;
      }
      show(
        check.pending > 0 && !check.notFound
          ? { kind: 'blocked', pending: check.pending }
          : { kind: 'confirm', lose: check.pending, stopsLater: subscribed && !online },
      );
    } finally {
      setBusy(false);
    }
  };

  const remove = async (lose: number) => {
    setBusy(true);
    setFailed(false);
    try {
      const result = await removeGroup(token, { shown: pending, lose });
      if (!result.removed) {
        // Entries came in meanwhile: asked again with their number.
        if (mounted.current) {
          show(result.notFound ? { kind: 'confirm', lose: result.pending, stopsLater: false } : { kind: 'blocked', pending: result.pending });
        }
        return;
      }
      // Leaving the route stops the group's store before its database goes; `replace`, so that going back does not open it again.
      navigate(result.next === undefined ? '~/' : `~/g/${result.next}`, { replace: true });
      filters.delete(token);
      void runRemovals(client).catch(() => undefined);
    } catch {
      if (mounted.current) {
        setFailed(true);
      }
    } finally {
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const close = () => {
    dialog.current?.close();
  };

  return (
    <>
      <button
        className={`${meStyles.card ?? ''} ${meStyles.rowButton ?? ''} ${styles.entry ?? ''}`}
        type="button"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => void ask()}
      >
        <span className={meStyles.rowText}>{m.remove_group()}</span>
      </button>
      <dialog
        ref={dialog}
        className={meStyles.sheet}
        aria-labelledby={titleId}
        onCancel={(event) => {
          if (busy) {
            event.preventDefault();
          }
        }}
        onPointerDown={backdrop.onPointerDown}
        onClick={(event) => {
          if (!busy) {
            backdrop.onClick(event);
          }
        }}
      >
        <div className={meStyles.sheetContent}>
          <span className={meStyles.handle} aria-hidden="true" />
          {sheet?.kind === 'blocked' ? (
            <>
              <h2 id={titleId} className={meStyles.sheetTitle}>
                {sheet.pending === 1 ? m.remove_blocked_title_one() : m.remove_blocked_title({ count: String(sheet.pending) })}
              </h2>
              <p className={styles.text}>{sheet.pending === 1 ? m.remove_blocked_text_one() : m.remove_blocked_text()}</p>
              <button className={meStyles.submit} type="button" onClick={close}>
                {m.remove_blocked_ok()}
              </button>
            </>
          ) : (
            <>
              <h2 id={titleId} className={meStyles.sheetTitle}>
                {m.remove_title()}
              </h2>
              {sheet === undefined || sheet.lose === 0 ? (
                <p className={styles.text}>{m.remove_text()}</p>
              ) : (
                <p className={`${styles.text ?? ''} ${styles.lost ?? ''}`}>
                  {sheet.lose === 1 ? m.remove_lost_one() : m.remove_lost({ count: String(sheet.lose) })}
                </p>
              )}
              {sheet?.stopsLater === true ? <p className={styles.note}>{m.remove_offline()}</p> : null}
              {failed ? (
                <p className={meStyles.error} role="alert">
                  {m.remove_failed()}
                </p>
              ) : null}
              <button
                className={`${meStyles.submit ?? ''} ${styles.danger ?? ''}`}
                type="button"
                aria-disabled={busy}
                onClick={() => {
                  if (!busy) {
                    void remove(sheet?.kind === 'confirm' ? sheet.lose : 0);
                  }
                }}
              >
                {sheet !== undefined && sheet.lose > 0 ? m.remove_lost_submit() : m.remove_submit()}
              </button>
              <button className={styles.cancel} type="button" disabled={busy} onClick={close}>
                {m.remove_cancel()}
              </button>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
