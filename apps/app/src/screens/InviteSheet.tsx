import { type ReactNode, useEffect, useId, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import sheet from '../styles/sheet.module.css';
import { CloseIcon } from './FormFrame.tsx';
import styles from './InviteSheet.module.css';
import meStyles from './Me.module.css';
import { ShareIcon, ShareOutcome, useShareLink } from './ShareLink.tsx';
import { useBackdropClose } from './useBackdropClose.ts';

/**
 * « Invite les autres », from the bottom over the group just created (decision `docs/decisions/plusieurs-groupes.md`, point j): the link to hand on,
 * as the button of the band does, or later. Escape, the backdrop, the cross and « Plus tard » close it; sharing leaves it open, to say what came of it.
 */
export function InviteSheet({
  token,
  title,
  onClosed,
}: {
  readonly token: string;
  readonly title: string;
  readonly onClosed: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const sharing = useShareLink(token, title);
  useEffect(() => {
    if (dialog.current?.open === false) {
      dialog.current.showModal();
    }
  }, []);
  const close = () => {
    dialog.current?.close();
  };
  return (
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={titleId} className={sheet.sheetTitle}>
            {m.invite_title()}
          </h2>
          <button className={sheet.close} type="button" aria-label={m.form_close()} onClick={close}>
            <CloseIcon />
          </button>
        </div>
        <p className={styles.text}>{m.invite_explanation()}</p>
        <button className={`${meStyles.submit ?? ''} ${styles.share ?? ''}`} type="button" onClick={() => void sharing.share()}>
          <ShareIcon />
          {m.invite_share()}
        </button>
        <div className={styles.outcome}>
          <ShareOutcome sharing={sharing} className={styles.manual} />
        </div>
        <button className={styles.later} type="button" onClick={close}>
          {m.invite_later()}
        </button>
      </div>
    </dialog>
  );
}
