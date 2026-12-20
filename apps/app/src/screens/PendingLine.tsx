import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { pendingInBalances } from '../model/group.ts';
import layout from './Layout.module.css';
import type { GroupView } from './view.ts';

/** What the balances count beyond the server's copy, said under each screen of the balances; nothing once all is sent. */
export function PendingLine({ view }: { readonly view: GroupView }): ReactNode {
  const counted = pendingInBalances(view);
  if (counted === 0) {
    return null;
  }
  return <p className={layout.muted}>{counted === 1 ? m.balances_pending_one() : m.balances_pending({ count: String(counted) })}</p>;
}
