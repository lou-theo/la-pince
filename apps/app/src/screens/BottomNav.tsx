import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import styles from './BottomNav.module.css';

/**
 * Part of the group a screen belongs to: the expenses (list and detail), the balances (the transfers included), the statistics, my page (`me`, the
 * tab « Moi » alone, which shows what is set on this phone below it) and the screens it opens (`members`: the tab of the group, its emoji and tags,
 * and the notifications), a member's sheet, or a form.
 */
export type Section = 'operations' | 'balances' | 'stats' | 'me' | 'members' | 'sheet' | 'form';

/** What frames a screen: its section, whether the menu at the bottom shows, and whether the band holds the screen's own bar instead of the group's. */
export interface Chrome {
  readonly section: Section;
  readonly nav: boolean;
  readonly screenBar: boolean;
  /** The band holds the filters, shared by the list and the statistics: with their two pills on the list, after the choice of a person on the statistics. */
  readonly filters: 'list' | 'stats' | undefined;
}

// The routes match with or without one trailing slash, as wouter's do.
const trimmed = (location: string) => location.replace(/(.)\/$/, '$1');

/**
 * Frame of a path under the group's link. The menu shows under the three tabs it leads to, the transfers included; my page, a member's sheet, an
 * operation opened and the forms take the whole screen with their own bar, a sheet opening from several screens, which its arrow leads back to. An unknown path keeps the
 * group's band, nothing filling a screen's own.
 */
export function chromeOf(location: string): Chrome {
  const path = trimmed(location);
  if (path === '/soldes' || path.startsWith('/soldes/')) {
    return { section: 'balances', nav: true, screenBar: path === '/soldes/remboursements', filters: undefined };
  }
  // An emoji of the group opened under the list, the import aside.
  const emojiOpened = /^\/moi\/groupe\/emoji\/[^/]+$/.test(path) && path !== '/moi/groupe/emoji/nouveau';
  if (
    path === '/moi' ||
    path === '/moi/notifications' ||
    path === '/moi/groupe' ||
    path === '/moi/groupe/emoji' ||
    emojiOpened ||
    /^\/moi\/groupe\/etiquettes(\/types)?(\/[^/]+)?$/.test(path)
  ) {
    return { section: path === '/moi' ? 'me' : 'members', nav: false, screenBar: true, filters: undefined };
  }
  if (/^\/membres\/[^/]+$/.test(path)) {
    return { section: 'sheet', nav: false, screenBar: true, filters: undefined };
  }
  if (/^\/(nouvelle-depense|nouveau-remboursement|nouveau-revenu|operations\/[^/]+\/modifier|moi\/groupe\/emoji\/nouveau)$/.test(path)) {
    return { section: 'form', nav: false, screenBar: true, filters: undefined };
  }
  // An operation opened, its bar leading back to the list and holding the way to edit it; its history, its bar leading back to the operation; or
  // one of its versions, its bar going from one version to the next.
  if (/^\/operations\/[^/]+(\/historique|\/versions\/[^/]+)?$/.test(path)) {
    return { section: 'operations', nav: false, screenBar: true, filters: undefined };
  }
  if (path === '/statistiques') {
    return { section: 'stats', nav: true, screenBar: false, filters: 'stats' };
  }
  return { section: 'operations', nav: true, screenBar: false, filters: path === '/' ? 'list' : undefined };
}

/**
 * Menu at the bottom of the group's screens: the expenses, the balances and the statistics, the current one marked, then the way to add an expense,
 * whose form closes back to the screen it opens from.
 */
export function BottomNav({ section }: { readonly section: Section }): ReactNode {
  const [location] = useLocation();
  return (
    <nav className={styles.nav} aria-label={m.tabs_label()}>
      <Tab href="/" active={section === 'operations'} label={m.tab_operations()}>
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
      </Tab>
      <Tab href="/soldes" active={section === 'balances'} label={m.tab_balances()}>
        <path d="M12 3v18M5 7h14M5 7l-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z" />
      </Tab>
      <Tab href="/statistiques" active={section === 'stats'} label={m.tab_stats()}>
        <path d="M5 20V11M12 20V4M19 20v-6" />
      </Tab>
      <Link className={styles.add} href="/nouvelle-depense" state={{ retour: trimmed(location) }} aria-label={m.operations_add_expense()}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        {m.tab_add()}
      </Link>
    </nav>
  );
}

function Tab({
  href,
  active,
  label,
  children,
}: {
  readonly href: string;
  readonly active: boolean;
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <Link className={active ? `${styles.tab ?? ''} ${styles.active ?? ''}` : styles.tab} href={href} aria-current={active ? 'page' : undefined}>
      <svg
        className={styles.icon}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
      {label}
    </Link>
  );
}
