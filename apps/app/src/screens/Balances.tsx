import { type ReactNode, useId } from 'react';
import { Link } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { sheetHref } from '../model/back.ts';
import { balanceOf, balanceWords, decorScale, decorSize, myBalanceSentence, signedBalance, standing } from '../model/balances.ts';
import type { BalanceLine } from '../model/group.ts';
import { Avatar } from './Avatar.tsx';
import styles from './Balances.module.css';
import { Chevron } from './Chevron.tsx';
import { Bag, Ball } from './Decor.tsx';
import layout from './Layout.module.css';
import { PendingLine } from './PendingLine.tsx';
import { type GroupView, shortName } from './view.ts';

/**
 * My balance and the way to the transfers that would settle the group, then the ranking of the others, the group owing the most to the first and the
 * last owing the group the most; each line opens the member's sheet.
 */
export function Balances({ view }: { readonly view: GroupView }): ReactNode {
  const title = useId();
  // Mine included: the bags and the balls of the others keep their size whoever reads the screen.
  const scale = decorScale(view.balances);
  const others = view.balances.filter((line) => line.member.id !== view.me);
  return (
    <>
      <MyBalance view={view} />
      <section className={styles.card} aria-labelledby={title}>
        <h2 id={title} className={layout.visuallyHidden}>
          {m.balances_title()}
        </h2>
        {others.length === 0 ? null : (
          <ul className={styles.ranking}>
            {others.map((line) => (
              <RankingLine key={line.member.id} view={view} line={line} scale={scale} />
            ))}
          </ul>
        )}
      </section>
      <PendingLine view={view} />
    </>
  );
}

function MyBalance({ view }: { readonly view: GroupView }) {
  const balance = balanceOf(view.balances, view.me);
  const count = view.transfers.length;
  return (
    <section className={styles.head} aria-label={m.balances_mine()}>
      <p className={`${styles.myBalance ?? ''} ${styles[standing(balance)] ?? ''}`}>{myBalanceSentence(balance)}</p>
      {count === 0 ? (
        <p className={styles.allSettled}>{m.balances_all_settled()}</p>
      ) : (
        <Link className={styles.settleAll} href="/soldes/remboursements">
          <span className={styles.settleAllCount}>{count === 1 ? m.balances_transfers_one() : m.balances_transfers({ count: String(count) })}</span>
          <Chevron />
        </Link>
      )}
    </section>
  );
}

function RankingLine({ view, line, scale }: { readonly view: GroupView; readonly line: BalanceLine; readonly scale: number }) {
  const { member, balance } = line;
  const where = standing(balance);
  return (
    <li>
      <Link className={styles.line} href={sheetHref(member.id, '/soldes')} aria-label={balanceWords(view.nameOf(member.id), balance)}>
        <span className={styles.avatar}>
          <Avatar member={member} view={view} />
          {where === 'ahead' ? <Bag className={styles.decor} size={decorSize(balance, scale)} /> : null}
          {where === 'owes' ? <Ball className={styles.decor} size={decorSize(balance, scale)} /> : null}
        </span>
        {/* Cut by an ellipsis when too long, whole in the tooltip and the link's name. */}
        <span className={styles.name} title={view.nameOf(member.id)}>
          {shortName(view, member.id)}
        </span>
        {/* A sign rather than a word; the link's name keeps the words. */}
        {where === 'settled' ? (
          <span className={styles.word}>{m.balances_settled()}</span>
        ) : (
          <span className={`${styles.amount ?? ''} ${styles[where] ?? ''}`}>{signedBalance(balance)}</span>
        )}
      </Link>
    </li>
  );
}
