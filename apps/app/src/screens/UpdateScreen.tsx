import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { useUpdateInstalling } from '../update/appUpdate.ts';
import styles from './UpdateScreen.module.css';

/** How long the new version may take before the screen says that the connection is slow. */
export const SLOW_UPDATE_MS = 5_000;

/**
 * The screen over the whole app while a new version installs, from its discovery to the reload (`src/update/appUpdate.ts`): the old version would
 * otherwise go on showing for seconds, then reload at once. A modal dialog, so that it covers a sheet left open too.
 */
export function UpdateScreen(): ReactNode {
  return useUpdateInstalling() ? <InstallingScreen /> : null;
}

/** The screen itself, open as soon as it is rendered. */
export function InstallingScreen(): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    const timer = setTimeout(() => {
      setSlow(true);
    }, SLOW_UPDATE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.screen}
      aria-labelledby={title}
      onCancel={(event) => {
        // Nothing to go back to: the reload comes by itself.
        event.preventDefault();
      }}
      onClose={() => {
        // A browser may close it anyway (the Android back gesture without a tap in the page): it stays up until the reload.
        dialog.current?.showModal();
      }}
    >
      <img className={styles.mascot} src="/logo.svg" alt="" />
      <h1 id={title} className={styles.title}>
        {m.update_title()}
      </h1>
      <p className={styles.wait} role="status">
        {slow ? m.update_slow() : m.update_wait()}
      </p>
      <span className={styles.ring} aria-hidden="true" />
    </dialog>
  );
}
