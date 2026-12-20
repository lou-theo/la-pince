import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { signedBalance, standing } from '../model/balances.ts';
import styles from './BalanceAmount.module.css';

/**
 * A balance on a card of the balances, its sign rather than words: `+139,23 €` in the blue of money the group owes, `−330,57 €` in the red of a
 * debt, « à jour » in grey at zero, as the screen of the balances; what is around it gives screen readers the words (`balanceWords`).
 */
export function BalanceAmount({ balance }: { readonly balance: number }): ReactNode {
  const where = standing(balance);
  return (
    <span className={`${styles.amount ?? ''} ${styles[where] ?? ''}`}>{where === 'settled' ? m.balances_settled() : signedBalance(balance)}</span>
  );
}
