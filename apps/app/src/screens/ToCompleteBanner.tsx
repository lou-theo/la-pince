import type { Emoji } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import type { WaitingExpense } from '../model/group.ts';
import { Chevron } from './Chevron.tsx';
import { OperationEmoji } from './EmojiGlyph.tsx';
import styles from './ToCompleteBanner.module.css';
import type { GroupView } from './view.ts';

// Emoji of the expenses shown, overlapping.
const MAX_EMOJI = 2;

interface ToCompleteBannerProps {
  /** The expenses that expect me, in the order of the list; nothing shows without any. */
  readonly expenses: readonly WaitingExpense[];
  readonly view: GroupView;
  readonly icon: Emoji | undefined;
  readonly onClick: () => void;
}

/** Over the list: how many expenses I have to complete and their titles on one line, a touch showing them. */
export function ToCompleteBanner({ expenses, view, icon, onClick }: ToCompleteBannerProps): ReactNode {
  if (expenses.length === 0) {
    return null;
  }
  return (
    <button className={styles.banner} type="button" onClick={onClick}>
      <span className={styles.emojis} aria-hidden="true">
        {expenses.slice(0, MAX_EMOJI).map((operation) => (
          <span key={operation.id} className={styles.emoji}>
            <OperationEmoji operation={operation} view={view} icon={icon} />
          </span>
        ))}
      </span>
      <span className={styles.text}>
        <span className={styles.title}>
          {expenses.length === 1 ? m.list_to_complete_one() : m.list_to_complete({ count: String(expenses.length) })}
        </span>
        <span className={styles.titles}>{expenses.map(({ title }) => title).join(', ')}</span>
      </span>
      <Chevron />
    </button>
  );
}
