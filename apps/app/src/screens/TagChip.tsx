import type { CSSProperties, ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { tagPalettes } from '../model/tagColors.ts';
import styles from './TagChip.module.css';

/**
 * The colors of a type as custom properties of an element, both themes at once: the CSS modules pick those of the theme shown
 * (`:root[data-theme='dark']`), so that a change of theme needs no render.
 */
export function tagStyle(hue: number): CSSProperties {
  const { light, dark } = tagPalettes(hue);
  // React types no custom property: the object holds nothing else.
  return {
    '--tag-light-tint': light.tint,
    '--tag-light-strong': light.strong,
    '--tag-dark-tint': dark.tint,
    '--tag-dark-strong': dark.strong,
  } as CSSProperties;
}

/** The class that gives an element with `tagStyle` the colors of the theme shown, as `--tag-tint`, `--tag-strong` and `--tag-on-strong`. */
export const tagColors: string = styles.colors ?? '';

/**
 * How a tag shows (decision `docs/decisions/etiquettes.md`, point 11): chosen by the app (tinted, a sparkle and a cross), offered (dashed border, a
 * +), chosen by me (the strong color, a check), or plain, as a list or a search shows a tag to pick.
 */
export type TagChipState = 'preselected' | 'suggested' | 'chosen' | 'plain';

interface TagChipProps {
  readonly name: string;
  /** Hue of the tag's type, which gives its colors. */
  readonly hue: number;
  readonly state: TagChipState;
  /** 34 px, a tag to touch, or smaller where it is only read. */
  readonly size?: 'regular' | 'small';
  /** Marks an archived tag, which a search still finds: a box and « archivée ». */
  readonly archived?: boolean;
  readonly onClick?: () => void;
  readonly disabled?: boolean;
}

/** What a touch does, said to a screen reader, the name first and « archivée » after it: « Transport, choisie par l'app, toucher pour retirer ». */
function labelOf(name: string, state: TagChipState, archived: boolean): string {
  const said = archived ? m.tag_chip_archived({ name }) : name;
  switch (state) {
    case 'preselected':
      return m.tag_chip_preselected({ name: said });
    case 'suggested':
      return m.tag_chip_suggested({ name: said });
    case 'chosen':
      return m.tag_chip_chosen({ name: said });
    case 'plain':
      return said;
  }
}

/** A tag as a button, in the colors of its type; pressed when it is chosen, by the app or by me. */
export function TagChip({ name, hue, state, size = 'regular', archived = false, onClick, disabled = false }: TagChipProps): ReactNode {
  return (
    <button
      className={`${styles.chip ?? ''} ${styles[state] ?? ''} ${size === 'small' ? (styles.small ?? '') : ''}`}
      style={tagStyle(hue)}
      type="button"
      aria-pressed={state === 'preselected' || state === 'chosen'}
      aria-label={labelOf(name, state, archived)}
      disabled={disabled}
      onClick={onClick}
    >
      {state === 'preselected' ? <SparkleIcon /> : null}
      {state === 'suggested' ? <TagIcon path="M12 5v14M5 12h14" /> : null}
      {state === 'chosen' ? <TagIcon path="M5 12.5l4.5 4.5L19 7.5" /> : null}
      {archived ? <ArchiveIcon /> : null}
      <span className={styles.name}>{name}</span>
      {archived ? <span className={styles.archived}>{m.group_tags_archived_mark()}</span> : null}
      {state === 'preselected' ? <TagIcon path="M6 6l12 12M18 6L6 18" /> : null}
    </button>
  );
}

/** The name of a type in its strong color after a dot of it, at the head of its section. */
export function TagTypeName({ name, hue }: { readonly name: string; readonly hue: number }): ReactNode {
  return (
    <span className={styles.typeName} style={tagStyle(hue)}>
      <span className={styles.dot} aria-hidden="true" />
      {name}
    </span>
  );
}

function TagIcon({ path }: { readonly path: string }) {
  return (
    <svg
      className={styles.icon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

function SparkleIcon() {
  return (
    <svg
      className={styles.icon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </svg>
  );
}

/** The box of an archived tag, also before « Archivées » in the list of the group's tags. */
export function ArchiveIcon({ className = styles.icon }: { readonly className?: string | undefined }): ReactNode {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
    </svg>
  );
}

/**
 * A tag only read, on an expense and in its history: tinted, its name in the strong color, nothing to touch (decision `docs/decisions/etiquettes.md`,
 * point 14). `struck` for the tag a version replaced.
 */
export function TagLabel({
  name,
  hue,
  size = 'regular',
  struck = false,
}: {
  readonly name: string;
  readonly hue: number;
  /** 26 px under the date of the detail, smaller in a line of the history. */
  readonly size?: 'regular' | 'small';
  readonly struck?: boolean;
}): ReactNode {
  return (
    <span className={`${styles.colors ?? ''} ${styles.label ?? ''} ${size === 'small' ? (styles.labelSmall ?? '') : ''}`} style={tagStyle(hue)}>
      <span className={styles.name}>{struck ? <s>{name}</s> : name}</span>
    </span>
  );
}
