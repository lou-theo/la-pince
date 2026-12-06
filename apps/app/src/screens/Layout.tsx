import { createContext, type ReactNode, use, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import styles from './Layout.module.css';

interface LayoutProps {
  readonly children: ReactNode;
  /** Title of the screen in the band, the app's name otherwise. */
  readonly title?: string;
  /** What stands before the title, the app's logo otherwise: the icon of the group on its screens. */
  readonly icon?: ReactNode;
  /** Buttons at the end of the band. */
  readonly actions?: ReactNode;
  /** A row of the band under the title, in the same column (the filters of the list). */
  readonly below?: ReactNode;
  /** Menu fixed at the bottom of the screen, which the page leaves room for. */
  readonly nav?: ReactNode;
  /** Makes the title a button that opens what it is given to (the sheet of my groups), with a chevron after it. */
  readonly onTitle?: () => void;
  /** The band holds the bar of the screen below (a form, a screen under a tab), filled by `ScreenBar`, instead of the logo, the title and the actions. */
  readonly screenBar?: boolean;
}

// The band of a screen that puts its own bar there: a form's state (changed, sending) lives in the form, not in the screen around it.
const BarContext = createContext<HTMLElement | null>(null);

/**
 * Frame of every screen: a band with the logo, or the icon of the group, and the title, the screen in one centered column, and the menu at the
 * bottom if any.
 */
export function Layout({ children, title, icon, actions, below, nav, onTitle, screenBar = false }: LayoutProps): ReactNode {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  return (
    <BarContext value={bar}>
      <header className={styles.band}>
        {screenBar ? (
          <div ref={setBar} className={styles.header} />
        ) : (
          <div className={styles.header}>
            <span className={styles.icon}>{icon ?? <Logo />}</span>
            {title === undefined ? (
              <span className={styles.name}>{m.app_name()}</span>
            ) : (
              <h1 className={onTitle === undefined ? styles.name : `${styles.name ?? ''} ${styles.nameButton ?? ''}`} title={title}>
                {onTitle === undefined ? title : <TitleButton title={title} label={m.groups_open({ title })} onClick={onTitle} />}
              </h1>
            )}
            {actions}
          </div>
        )}
        {screenBar || below === undefined ? null : <div className={styles.below}>{below}</div>}
      </header>
      <div className={nav === undefined ? styles.page : `${styles.page ?? ''} ${styles.withNav ?? ''}`}>
        <main className={styles.main}>{children}</main>
      </div>
      {nav}
    </BarContext>
  );
}

/** A title that opens a sheet, a chevron after it, cut in its heading as the title is (`name` and `nameButton` on the heading). */
export function TitleButton({ title, label, onClick }: { readonly title: string; readonly label: string; readonly onClick: () => void }): ReactNode {
  return (
    <button className={styles.titleButton} type="button" aria-haspopup="dialog" aria-label={label} onClick={onClick}>
      <span className={styles.titleText}>{title}</span>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>
  );
}

/** The app's logo in the band, `public/logo.svg`: on the screens without a group, and for a group without an icon (decision `docs/decisions/emoji.md`, point 7). */
export function Logo(): ReactNode {
  return <img className={styles.logo} src="/logo.svg" alt="" />;
}

/** What a screen shows in the band of a `Layout` given `screenBar`: nothing until the band is there. */
export function ScreenBar({ children }: { readonly children: ReactNode }): ReactNode {
  const bar = use(BarContext);
  return bar === null ? null : createPortal(children, bar);
}

/**
 * The band of a screen under a tab or opened from one: a link back (not the browser's back, the screen being reachable by its address), the title,
 * and what the screen adds below them (`children`, the tabs of my page). A step of an arrival in a group, which has no address, goes back by `onBack`.
 */
export function BackBar({
  label,
  title,
  children,
  ...back
}: ({ readonly href: string } | { readonly onBack: () => void }) & {
  readonly label: string;
  readonly title: string;
  readonly children?: ReactNode;
}): ReactNode {
  const arrow = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
  return (
    <ScreenBar>
      {'href' in back ? (
        <Link className={styles.iconButton} href={back.href} aria-label={label}>
          {arrow}
        </Link>
      ) : (
        <button className={styles.iconButton} type="button" aria-label={label} onClick={back.onBack}>
          {arrow}
        </button>
      )}
      <h1 className={`${styles.name ?? ''} ${styles.subTitle ?? ''}`} title={title}>
        {title}
      </h1>
      {children}
    </ScreenBar>
  );
}
