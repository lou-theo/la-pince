import type { ReactNode } from 'react';
import { useId } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { type ChosenPreferences, expenseBoxes, type ExpenseNotices, withAdded, withChanged } from '../model/notificationSettings.ts';
import { Checkbox } from './Checkbox.tsx';
import { Chevron } from './Chevron.tsx';
import { InstallGuideLink } from './InstallOffer.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import me from './Me.module.css';
import styles from './Notifications.module.css';
import { Switch } from './Switch.tsx';
import type { GroupNotifications, NotificationStatus } from './useGroupNotifications.ts';

// What the line of my page says of each status; nothing while the phone checks, or where the instance or the browser offers no notifications.
function lineValue(status: NotificationStatus): string | undefined {
  switch (status) {
    case 'checking':
    case 'hidden':
      return undefined;
    case 'on':
      return m.notifications_line_on();
    case 'denied':
      return m.notifications_line_denied();
    case 'off':
    case 'home_screen':
      return m.notifications_line_off();
  }
}

/** The line « Notifications » of my page, which says where they stand on this phone for the group and opens their screen. */
export function NotificationsLine({ notifications }: { readonly notifications: GroupNotifications }): ReactNode {
  const hint = useId();
  const value = lineValue(notifications.status);
  if (value === undefined) {
    return null;
  }
  return (
    <Link className={`${me.card ?? ''} ${me.rowButton ?? ''}`} href="/moi/notifications" aria-label={m.notifications_title()} aria-describedby={hint}>
      <span className={me.rowText}>{m.notifications_title()}</span>
      <span id={hint} className={me.rowHint}>
        {value}
      </span>
      <Chevron />
    </Link>
  );
}

interface NotificationsProps {
  readonly title: string;
  /** The threshold of the relaunch of the refunds of the group, in cents, which the settings of the refunds name. */
  readonly threshold: number;
  readonly notifications: GroupNotifications;
}

/**
 * The screen of the notifications of the group on this phone: the switch « Recevoir les notifications », then, once on, what they tell, each box
 * saved at its touch. Blocked in the browser, or on an iPhone outside the app of its home screen, a text says why in place of the switch, the
 * iPhone's guide one touch away. Nothing below the bar where the instance or the browser offers no notifications.
 */
export function Notifications({ title, threshold, notifications }: NotificationsProps): ReactNode {
  const { status, message } = notifications;
  return (
    <>
      <BackBar href="/moi" label={m.notifications_back()} title={m.notifications_title()} />
      {status === 'home_screen' ? (
        <div className={me.card}>
          <div className={styles.panel}>
            <p className={layout.muted}>{m.notifications_home_screen()}</p>
            <InstallGuideLink title={title}>{m.notifications_home_screen_guide()}</InstallGuideLink>
          </div>
        </div>
      ) : null}
      {status === 'denied' ? (
        <div className={me.card}>
          <div className={styles.panel}>
            <p className={layout.muted}>{m.notifications_denied()}</p>
          </div>
        </div>
      ) : null}
      {status === 'on' || status === 'off' ? <Receive notifications={notifications} /> : null}
      <p className={styles.message} aria-live="polite">
        {message}
      </p>
      {status === 'on' ? (
        <Settings threshold={threshold} preferences={notifications.preferences} onChoose={(chosen) => void notifications.choose(chosen)} />
      ) : null}
    </>
  );
}

function Receive({ notifications }: { readonly notifications: GroupNotifications }) {
  const { status, busy } = notifications;
  return (
    <div className={me.section}>
      <ul className={me.card}>
        <li>
          <label className={`${styles.setting ?? ''} ${styles.receive ?? ''}`}>
            <span className={me.rowText}>{m.notifications_receive()}</span>
            <Switch
              checked={status === 'on'}
              disabled={busy}
              onChange={(on) => {
                // Activated from my page: who I am is the one this phone already knows.
                void (on ? notifications.enable() : notifications.disable());
              }}
            />
          </label>
        </li>
      </ul>
      <p className={`${me.hint ?? ''} ${styles.hint ?? ''}`}>{m.notifications_receive_hint()}</p>
    </div>
  );
}

function Settings({
  threshold,
  preferences,
  onChoose,
}: {
  readonly threshold: number;
  readonly preferences: ChosenPreferences;
  readonly onChoose: (chosen: ChosenPreferences) => void;
}) {
  const expenses = useId();
  const toComplete = useId();
  const refunds = useId();
  const amount = formatCents(threshold);
  const box = (key: 'toComplete' | 'completed' | 'reminders' | 'belowThreshold' | 'weeklyBelowThreshold' | 'refundRequests', label: string) => (
    <li>
      <label className={styles.setting}>
        <span className={me.rowText}>{label}</span>
        <Checkbox
          checked={preferences[key]}
          onChange={(checked) => {
            onChoose({ ...preferences, [key]: checked });
          }}
        />
      </label>
    </li>
  );
  return (
    <>
      <section className={me.section} aria-labelledby={expenses}>
        <h2 id={expenses} className={me.sectionTitle}>
          {m.notifications_expenses()}
        </h2>
        <ul className={me.card}>
          <ExpenseLine
            label={m.notifications_concerning()}
            notices={preferences.concerning}
            onChange={(concerning) => {
              onChoose({ ...preferences, concerning });
            }}
          />
          <ExpenseLine
            label={m.notifications_others()}
            notices={preferences.others}
            onChange={(others) => {
              onChoose({ ...preferences, others });
            }}
          />
        </ul>
        <p className={`${me.hint ?? ''} ${styles.hint ?? ''}`}>{m.notifications_deletions_hint()}</p>
      </section>
      <section className={me.section} aria-labelledby={toComplete}>
        <h2 id={toComplete} className={me.sectionTitle}>
          {m.notifications_to_complete()}
        </h2>
        <ul className={me.card}>
          {box('toComplete', m.notifications_my_part())}
          {box('completed', m.notifications_completed())}
          {box('reminders', m.notifications_reminders())}
        </ul>
      </section>
      <section className={me.section} aria-labelledby={refunds}>
        <h2 id={refunds} className={me.sectionTitle}>
          {m.notifications_refunds()}
        </h2>
        <ul className={me.card}>
          {box('belowThreshold', m.notifications_below_threshold({ amount }))}
          {box('weeklyBelowThreshold', m.notifications_weekly_below_threshold())}
          {box('refundRequests', m.notifications_refund_requests())}
        </ul>
        <p className={`${me.hint ?? ''} ${styles.hint ?? ''}`}>{m.notifications_threshold_hint({ amount })}</p>
      </section>
    </>
  );
}

/** A line of expenses, those that concern me or the others: « Ajouts », and « Modifications », greyed without them. */
function ExpenseLine({
  label,
  notices,
  onChange,
}: {
  readonly label: string;
  readonly notices: ExpenseNotices;
  readonly onChange: (notices: ExpenseNotices) => void;
}) {
  const title = useId();
  const { added, changed } = expenseBoxes(notices);
  return (
    <li className={styles.choice}>
      <span id={title} className={styles.choiceTitle}>
        {label}
      </span>
      <div className={styles.pair} role="group" aria-labelledby={title}>
        <label className={styles.pairItem}>
          <Checkbox
            checked={added}
            onChange={(checked) => {
              onChange(withAdded(checked));
            }}
          />
          {m.notifications_added()}
        </label>
        <label className={`${styles.pairItem ?? ''} ${added ? '' : (styles.greyed ?? '')}`}>
          <Checkbox
            checked={changed}
            disabled={!added}
            onChange={(checked) => {
              onChange(withChanged(notices, checked));
            }}
          />
          {m.notifications_changed()}
        </label>
      </div>
    </li>
  );
}
