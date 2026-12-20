import type { TagId, TagType, TagTypeId } from '@la-pince/core';
import { type CSSProperties, type ReactNode, useId, useRef, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { countPercents, type Spent, type TagSpending } from '../model/stats.ts';
import { SHADES, tagShades } from '../model/tagColors.ts';
import { lowerFirst } from '../model/tags.ts';
import { keepTouch, StatsLink, touchGroup, useChartTouch, useStatsLink } from './chartTouch.tsx';
import sheet from './Statistics.module.css';
import blocksStyles from './StatsBlocks.module.css';
import { expenses, percentText, theseExpenses } from './StatsBlocks.tsx';
import { StatsCard, StatsTable } from './StatsCard.tsx';
import styles from './StatsTags.module.css';
import { ArchiveIcon, tagColors, tagStyle } from './TagChip.tsx';
import { useBackdropClose } from './useBackdropClose.ts';

/** The expenses kept split by the tags of a type. */
export interface TagBlock {
  readonly type: TagType;
  readonly spending: TagSpending;
}

/**
 * The block « Par étiquette » (decision `docs/decisions/etiquettes.md`, point 16): the expenses kept by the tags of a type, in a ring. The type is
 * `chosen` while the group has it, otherwise the first of the group with a tag in the filters; none when no expense kept carries a tag.
 */
export function TagRing({
  blocks,
  chosen,
  onChoose,
}: {
  /** One per type of the group, in its order. */
  readonly blocks: readonly TagBlock[];
  readonly chosen: TagTypeId | undefined;
  readonly onChoose: (type: TagTypeId) => void;
}): ReactNode {
  const tagged = blocks.find((block) => block.spending.rows.length > 0);
  if (tagged === undefined) {
    return null;
  }
  const block = blocks.find((each) => each.type.id === chosen) ?? tagged;
  // Not keyed by the type: remounting would drop the focus the sheet gives back to the pill.
  return <TypeBlock block={block} blocks={blocks} onChoose={onChoose} />;
}

/** A line of the list and a slice of the ring: a tag, the tags past the sixth, or the expenses without a tag of the type. */
interface Part extends Spent {
  readonly key: string;
  readonly name: string;
  /** The tags its link opens, `null` for « Sans <type> ». */
  readonly tags: readonly (TagId | null)[];
  readonly archived?: boolean;
  /** The shades of both themes, or the grey of the rest. */
  readonly shade: CSSProperties | 'rest';
}

function TypeBlock({
  block,
  blocks,
  onChoose,
}: {
  readonly block: TagBlock;
  readonly blocks: readonly TagBlock[];
  readonly onChoose: (type: TagTypeId) => void;
}) {
  const { type, spending } = block;
  // Unfolded for one type: another type shows folded.
  const [openFor, setOpenFor] = useState<TagTypeId | undefined>(undefined);
  const open = openFor === type.id;
  const title = m.stats_tags_title();
  const shades = tagShades(type.hue);
  const shadeOf = (index: number) => {
    const at = Math.min(index, SHADES);
    // React types no custom property: the object holds nothing else.
    return { '--shade-light': shades.light[at], '--shade-dark': shades.dark[at] } as CSSProperties;
  };
  const tags: Part[] = spending.rows.map(({ tag, total, count }, index) => ({
    // Apart from the keys of « others » and « without », which a tag may take as its id.
    key: `tag:${tag.id}`,
    name: tag.name,
    tags: [tag.id],
    archived: tag.archived,
    total,
    count,
    shade: shadeOf(index),
  }));
  const others = tags.slice(SHADES);
  // Hidden at zero: a type every expense kept carries.
  const without: Part[] =
    spending.without.count === 0
      ? []
      : [{ key: 'without', name: m.stats_tags_without({ type: lowerFirst(type.name) }), tags: [null], ...spending.without, shade: 'rest' }];
  const every = [...tags, ...without];
  // Computed once over every line, so that a tag shows the same percent folded, unfolded and in the table; the folded line adds those it holds.
  const percentOf = new Map(countPercents(every.map((part) => part.total)).map((percent, index) => [every[index]?.key, percent]));
  const percentOfOthers = others.reduce((sum, part) => sum + toNumber(percentOf.get(part.key)), 0);
  const folded: Part[] =
    others.length === 0
      ? tags
      : [
          ...tags.slice(0, SHADES),
          {
            key: 'others',
            name: others.length === 1 ? m.stats_tags_others_one() : m.stats_tags_others({ count: String(others.length) }),
            tags: others.flatMap((part) => part.tags),
            total: others.reduce((sum, part) => sum + part.total, 0),
            count: others.reduce((sum, part) => sum + part.count, 0),
            shade: shadeOf(SHADES),
          },
        ];
  const percentOfPart = (part: Part) => (part.key === 'others' ? (percentOfOthers === 0 ? 'under1' : percentOfOthers) : percentOf.get(part.key));
  const shown = [...(open ? tags : folded), ...without];
  const { touched, buttonProps } = useChartTouch(
    'tags',
    shown.map((part) => part.key),
    'vertical',
  );
  const link = useStatsLink();
  // The ring keeps the folded slice when the list unfolds: a tag touched among those it holds lights it up, and a touch on it folds the list back.
  const ringParts = [...folded, ...without];
  const lit = others.some((part) => part.key === touched) ? 'others' : touched;
  const onSlice = (key: string) => {
    if (key === 'others' && open) {
      setOpenFor(undefined);
    }
    buttonProps(key).onClick();
  };
  return (
    <StatsCard title={title} note={m.stats_tags_note()} action={<TypeChoice blocks={blocks} type={type} onChoose={onChoose} />}>
      <Ring parts={ringParts} spent={spending} lit={lit} onSlice={onSlice} />
      <ul className={`${styles.rows ?? ''} ${touched === undefined ? '' : (blocksStyles.dimmed ?? '')}`} {...touchGroup('tags')}>
        {shown.map((part) => {
          const on = part.key === touched;
          return (
            <li key={part.key} className={`${blocksStyles.touchable ?? ''} ${on ? (blocksStyles.touched ?? '') : ''}`} {...(on ? keepTouch : {})}>
              <button
                className={styles.row}
                aria-label={m.stats_tags_row({
                  name: part.archived === true ? m.tag_chip_archived({ name: part.name }) : part.name,
                  count: expenses(part.count),
                  amount: formatCents(part.total),
                  percent: percentText(percentOfPart(part)),
                })}
                {...buttonProps(part.key)}
              >
                <span
                  className={`${styles.swatch ?? ''} ${shadeClass(part)}`}
                  style={part.shade === 'rest' ? undefined : part.shade}
                  aria-hidden="true"
                />
                <span className={styles.label}>
                  <span className={styles.name}>{part.name}</span>
                  <span className={styles.count}>
                    {expenses(part.count)}
                    {part.archived === true ? (
                      <>
                        <ArchiveIcon className={styles.archive} />
                        {m.group_tags_archived_mark()}
                      </>
                    ) : null}
                  </span>
                </span>
                <span className={styles.amount}>{formatCents(part.total)}</span>
                <span className={styles.percent}>{percentText(percentOfPart(part))}</span>
              </button>
              {on ? (
                <span className={blocksStyles.inRow}>
                  <StatsLink link={link({ kind: 'tags', type: type.id, tags: part.tags })} text={theseExpenses} />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {others.length === 0 ? null : (
        <button
          className={styles.more}
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpenFor(open ? undefined : type.id);
          }}
        >
          {open ? m.stats_less() : m.stats_tags_more({ count: String(tags.length) })}
        </button>
      )}
      <StatsTable
        caption={m.stats_tags_caption({ type: type.name })}
        head={[m.stats_tags_tag(), m.stats_size_expenses(), m.stats_tags_amount(), m.stats_tags_percent()]}
        rows={every.map((part) => ({
          key: part.key,
          cells: [
            part.archived === true ? m.tag_chip_archived({ name: part.name }) : part.name,
            String(part.count),
            formatCents(part.total),
            percentText(percentOf.get(part.key)),
          ],
        }))}
      />
    </StatsCard>
  );
}

const toNumber = (percent: number | 'under1' | undefined) => (typeof percent === 'number' ? percent : 0);

const shadeClass = (part: Part) => (part.shade === 'rest' ? (styles.rest ?? '') : (styles.shade ?? ''));

// Geometry of the ring, in pixels: its box, the middle of its band and the band's width.
const SIZE = 160;
const RADIUS = 65;
const BAND = 22;
// What the band of a slice touched gains, within the box.
const LIT = 6;
const LENGTH = 2 * Math.PI * RADIUS;
// Along the middle of the band: the space between two slices, and the shortest slice, so that a tag of a few cents still shows.
const GAP = 1.5;
const MIN_SLICE = 2;

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * The parts as slices of a ring, clockwise from the top, the total and the number of expenses in its middle; drawn as dashes of a circle, so that a
 * single part makes a whole one. A slice touched at the finger (`onSlice`) touches its line; the slice `lit` stands out in a wider band, the
 * others dimmed. Hidden from screen readers and out of the keyboard's way, which read and touch the lines.
 */
function Ring({
  parts,
  spent,
  lit,
  onSlice,
}: {
  readonly parts: readonly Part[];
  readonly spent: Spent;
  readonly lit: string | undefined;
  readonly onSlice: (key: string) => void;
}) {
  const gap = parts.length > 1 ? GAP : 0;
  const room = LENGTH - gap * parts.length;
  // A slice too short to see takes the shortest, the others sharing what is left in proportion.
  const short = parts.filter((part) => (part.total * room) / spent.total < MIN_SLICE);
  const shortTotal = short.reduce((sum, part) => sum + part.total, 0);
  const spread = room - MIN_SLICE * short.length;
  const lengths = parts.map((part) => (short.includes(part) ? MIN_SLICE : (spread * part.total) / (spent.total - shortTotal)));
  const center = SIZE / 2;
  return (
    <div className={styles.ring}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${String(SIZE)} ${String(SIZE)}`} aria-hidden="true">
        {parts.map((part, index) => {
          const length = lengths[index] ?? 0;
          const start = gap / 2 + lengths.slice(0, index).reduce((sum, before) => sum + before + gap, 0);
          return (
            <circle
              key={part.key}
              className={`${styles.slice ?? ''} ${shadeClass(part)} ${lit !== undefined && part.key !== lit ? (sheet.dim ?? '') : ''}`}
              style={part.shade === 'rest' ? undefined : part.shade}
              cx={center}
              cy={center}
              r={RADIUS}
              strokeWidth={part.key === lit ? BAND + LIT : BAND}
              onClick={() => {
                onSlice(part.key);
              }}
              {...keepTouch}
              strokeDasharray={`${String(round(length))} ${String(round(LENGTH))}`}
              strokeDashoffset={round(-start)}
              transform={`rotate(-90 ${String(center)} ${String(center)})`}
            />
          );
        })}
        <text className={styles.ringTotal} x={center} y={center - 2} textAnchor="middle">
          {formatCents(spent.total)}
        </text>
        <text className={styles.ringCount} x={center} y={center + 15} textAnchor="middle">
          {expenses(spent.count)}
        </text>
      </svg>
    </div>
  );
}

/** The type shown, a pill in its colors at the head of the block: a touch opens the sheet of the group's types, a touch on one chooses it. */
function TypeChoice({
  blocks,
  type,
  onChoose,
}: {
  readonly blocks: readonly TagBlock[];
  readonly type: TagType;
  readonly onChoose: (type: TagTypeId) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  return (
    <>
      <button
        className={`${styles.chip ?? ''} ${tagColors}`}
        style={tagStyle(type.hue)}
        type="button"
        aria-haspopup="dialog"
        aria-label={m.stats_tags_type({ type: type.name })}
        onClick={() => {
          dialog.current?.showModal();
        }}
      >
        <span className={styles.chipName}>{type.name}</span>
        <Icon path="M6 9l6 6 6-6" />
      </button>
      <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} {...backdrop}>
        <div className={sheet.sheetContent}>
          <span className={sheet.handle} aria-hidden="true" />
          <h2 id={titleId} className={sheet.sheetTitle}>
            {m.stats_tags_sheet_title()}
          </h2>
          <ul className={styles.types}>
            {blocks.map((each) => {
              const current = each.type.id === type.id;
              const count = each.spending.rows.length;
              return (
                <li key={each.type.id}>
                  <button
                    className={styles.type}
                    type="button"
                    {...(current ? { 'aria-current': true } : {})}
                    onClick={() => {
                      onChoose(each.type.id);
                      dialog.current?.close();
                    }}
                  >
                    <span className={`${styles.dot ?? ''} ${tagColors}`} style={tagStyle(each.type.hue)} aria-hidden="true" />
                    <span className={styles.typeText}>
                      <span className={current ? styles.current : undefined}>{each.type.name}</span>
                      <span className={styles.typeCount}>
                        {count === 0 ? m.stats_tags_none() : count === 1 ? m.stats_tags_count_one() : m.stats_tags_count({ count: String(count) })}
                      </span>
                    </span>
                    {current ? <Icon className={styles.check} path="M5 12.5l4.5 4.5L19 7.5" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </dialog>
    </>
  );
}

function Icon({ path, className }: { readonly path: string; readonly className?: string | undefined }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
