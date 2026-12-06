import type { MemberId } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import arrival from './Arrival.module.css';
import { Layout } from './Layout.tsx';
import styles from './NotificationsStep.module.css';
import { Steps } from './Steps.tsx';
import type { GroupNotifications } from './useGroupNotifications.ts';

/** The notifications as an arrival sees them: whether it asks for them, undefined while the phone checks, and the way to activate them. */
export interface ArrivalNotifications {
  /** Fixed once known: activating them on this screen does not take it away. */
  readonly asks: boolean | undefined;
  readonly notifications: GroupNotifications;
}

interface NotificationsStepProps {
  readonly title: string;
  /** The icon of the group in the band. */
  readonly icon: ReactNode;
  /** Its place in the points of the arrival, the last one. */
  readonly step: number;
  readonly member: MemberId;
  /** Whether `member` is still who I am, read when an activation saves its subscription: « Plus tard » stays open while it runs. */
  readonly stillMe: (member: MemberId) => boolean;
  readonly notifications: GroupNotifications;
  /** On to the group: activated, refused in the browser's prompt, or « Plus tard ». */
  readonly onDone: () => void;
}

/**
 * « Recevoir les notifications ? », the last step of an arrival in a group, and the first one after creating it, before « Invite les autres »
 * (decision `docs/decisions/plusieurs-groupes.md`, point m). « Activer » asks the browser's permission the first time only; a prompt dismissed or a
 * subscription that failed keeps the screen, « Plus tard » always open to the group.
 */
export function NotificationsStep({ title, icon, step, member, stillMe, notifications, onDone }: NotificationsStepProps): ReactNode {
  const { busy, message } = notifications;
  const activate = async () => {
    if (busy) {
      return;
    }
    const status = await notifications.enable({ title, member }, () => stillMe(member));
    // Refused, nothing more to ask here: my page says how to allow them.
    if (status === 'on' || status === 'denied') {
      onDone();
    }
  };
  return (
    <Layout title={title} icon={icon}>
      <div className={arrival.stack}>
        <Steps step={step} count={step} />
        <div className={arrival.hero}>
          <span className={styles.bell}>
            <BellIcon />
          </span>
          <h2 className={arrival.title}>{m.arrival_notifications_title()}</h2>
          <p className={arrival.explanation}>{m.arrival_notifications_explanation()}</p>
        </div>
        {message === undefined ? null : (
          <p className={styles.error} role="alert">
            {message}
          </p>
        )}
        <div className={styles.actions}>
          <button className={styles.submit} type="button" aria-disabled={busy} onClick={() => void activate()}>
            {m.arrival_notifications_enable()}
          </button>
          <button className={styles.later} type="button" onClick={onDone}>
            {m.arrival_notifications_later()}
          </button>
          <p className={styles.hint}>{m.arrival_notifications_hint()}</p>
        </div>
      </div>
    </Layout>
  );
}

function BellIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </svg>
  );
}
