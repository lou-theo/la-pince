import type { MemberId } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import type { PushPlatform } from '../sync/push.ts';
import { InstallGuideLink } from './InstallOffer.tsx';
import layout from './Layout.module.css';
import styles from './Notifications.module.css';
import { useGroupNotifications } from './useGroupNotifications.ts';

interface NotificationsProps {
  readonly token: string;
  readonly title: string;
  /** Who I am: the member whose notices this phone receives, followed when it changes. */
  readonly member: MemberId;
  /** The browser's APIs by default; tests hand a fake one. */
  readonly platform?: PushPlatform;
}

/**
 * The notifications of the group on this phone: activation, a test notification, deactivation. Hidden on an instance without notifications and in
 * browsers without the Push API, save on an iPhone, told to add the app to its home screen first, its guide one touch away.
 */
export function Notifications({ token, title, member, platform }: NotificationsProps): ReactNode {
  const { status, message, busy, enable, disable, test } = useGroupNotifications({ token, as: { title, member }, platform });

  if (status === 'checking' || status === 'hidden') {
    return null;
  }
  return (
    <div className={styles.notifications}>
      {status === 'home_screen' ? (
        <>
          <p className={layout.muted}>{m.notifications_home_screen()}</p>
          <InstallGuideLink title={title}>{m.notifications_home_screen_guide()}</InstallGuideLink>
        </>
      ) : null}
      {status === 'denied' ? <p className={layout.muted}>{m.notifications_denied()}</p> : null}
      {status === 'off' ? (
        <>
          <button className={layout.link} type="button" disabled={busy} onClick={() => void enable({ title, member })}>
            {m.notifications_enable()}
          </button>
          <span className={layout.muted}>{m.notifications_explanation()}</span>
        </>
      ) : null}
      {status === 'on' ? (
        <>
          <span className={layout.muted}>{m.notifications_on()}</span>
          <button className={layout.link} type="button" disabled={busy} onClick={() => void test()}>
            {m.notifications_test()}
          </button>
          <button className={layout.link} type="button" disabled={busy} onClick={() => void disable()}>
            {m.notifications_disable()}
          </button>
        </>
      ) : null}
      <p className={layout.muted} aria-live="polite">
        {message}
      </p>
    </div>
  );
}
