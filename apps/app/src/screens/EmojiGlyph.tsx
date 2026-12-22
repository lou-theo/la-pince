import type { Emoji } from '@la-pince/core';
import { type ReactNode, useReducer } from 'react';

import { groupEmojiById, resolvedEmoji, shownEmoji } from '../model/emojiDisplay.ts';
import type { OperationView } from '../model/group.ts';
import styles from './EmojiGlyph.module.css';
import type { GroupView } from './view.ts';

export type EmojiView = Pick<GroupView, 'groupEmoji' | 'emojiImageOf' | 'readAt'>;

// When each image of the group's emoji last failed to load, by address, as for the photos of `Avatar`: shared by every glyph, tried again once a
// later read of the group has ended.
const failed = new Map<string, number>();
// Images seen loaded, by address: shown at once afterwards, without their fallback for a frame.
const loaded = new Set<string>();

/**
 * An emoji as drawn, at the size of `--emoji-size`: one of Unicode by its characters, one of the group by its image, a deleted one by its
 * replacement; `fallback` for one unknown to the group or deleted for none, and in place of an image not loaded yet or that failed (offline and never
 * kept, missing a moment from the server's store just after an import), which is tried again after the next read of the group. Decorative, its name
 * said by the control that holds it.
 */
export function EmojiGlyph({
  emoji,
  view,
  fallback = null,
}: {
  readonly emoji: Emoji;
  readonly view: EmojiView;
  readonly fallback?: ReactNode;
}): ReactNode {
  const [, changed] = useReducer((count: number) => count + 1, 0);
  const shown = resolvedEmoji(emoji, view.groupEmoji);
  if (shown === undefined) {
    return fallback;
  }
  if (typeof shown === 'string') {
    return (
      <span className={styles.glyph} aria-hidden="true">
        {shown}
      </span>
    );
  }
  const known = groupEmojiById(shown.group, view.groupEmoji);
  const url = known === undefined ? undefined : view.emojiImageOf(known);
  if (url === undefined) {
    return fallback;
  }
  const failedAt = failed.get(url);
  if (failedAt !== undefined && failedAt >= view.readAt) {
    return fallback;
  }
  // Without a fallback, the image shows as it loads: nothing else could stand in its place.
  const ready = fallback === null || loaded.has(url);
  return (
    <>
      {ready ? null : fallback}
      {/* A new element at each try: the one that failed would not ask again for the same address. */}
      <img
        key={`${url}#${String(failedAt)}`}
        className={ready ? styles.image : `${styles.image ?? ''} ${styles.loading ?? ''}`}
        src={url}
        alt=""
        aria-hidden="true"
        decoding="async"
        onLoad={() => {
          loaded.add(url);
          if (!ready) {
            changed();
          }
        }}
        onError={() => {
          failed.set(url, Date.now());
          loaded.delete(url);
          changed();
        }}
      />
    </>
  );
}

/** La Pince, `public/logo.svg` without the square of the icon, in place of the icon of a group that has none (decision `docs/decisions/emoji.md`, point 7). */
export function Mascot(): ReactNode {
  return <img className={styles.mascot} src="/logo.svg" alt="" aria-hidden="true" />;
}

/** The default emoji, at the size of `--emoji-default-size`: the icon of the group greyed, or the mascot for a group without one or whose image is missing. */
function DefaultEmoji({ icon, view }: { readonly icon: Emoji | undefined; readonly view: EmojiView }) {
  return (
    <span className={styles.faded} aria-hidden="true">
      {icon === undefined ? <Mascot /> : <EmojiGlyph emoji={icon} view={view} fallback={<Mascot />} />}
    </span>
  );
}

/**
 * The emoji of an operation (`shownEmoji`): 🤝 for a reimbursement, its own, else the default emoji, also in place of an image of the group not
 * loaded. `icon`: the icon of the group as shown (`iconOf`), read once by the list rather than once per line.
 */
export function OperationEmoji({
  operation,
  view,
  icon,
}: {
  readonly operation: Pick<OperationView, 'kind' | 'emoji'>;
  readonly view: EmojiView;
  readonly icon: Emoji | undefined;
}): ReactNode {
  const emoji = shownEmoji(operation, view.groupEmoji);
  const fallback = <DefaultEmoji icon={icon} view={view} />;
  return emoji === undefined ? fallback : <EmojiGlyph emoji={emoji} view={view} fallback={fallback} />;
}
