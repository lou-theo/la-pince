import type { Member, MemberId, ReceiptRow } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import { captureRemoval, type CaptureView, captureView, type FrameKind, frameKind, type ViewerLine } from '../model/captureViewer.ts';
import { compactDay } from '../model/dates.ts';
import { formatCents } from '../model/money.ts';
import type { FormState } from '../model/operationForm.ts';
import { readyToSplit, type TicketCapture, type TicketCaptures } from '../model/ticketCaptures.ts';
import type { TicketAction } from '../model/ticketImport.ts';
import sheet from '../styles/sheet.module.css';
import styles from './CaptureViewer.module.css';
import { CloseIcon } from './FormFrame.tsx';
import { TrashIcon } from './GroupEmojiDetail.tsx';
import layout from './Layout.module.css';
import { LineSheet, type OpenItem } from './LineSheet.tsx';
import { useBackdropClose } from './useBackdropClose.ts';
import type { MissingCapture } from './useKeptCaptures.ts';
import type { GroupView } from './view.ts';

/** The captures of an import, or those kept with a saved expense, as the viewer shows and takes them out. */
export interface ViewerReceipt {
  readonly captures: TicketCaptures;
  readonly picture: (key: string) => string | undefined;
  /**
   * Takes a capture out, the order then read again on those left; the last one taken out, the expense goes back to a plain one. None while a
   * capture kept may still bring its reading (`captureRemovable`).
   */
  readonly onRemove?: (key: string) => void;
  /** Whether `onRemove` takes this capture out: those a saved expense keeps wait while captures added to it are read with them. None, every one. */
  readonly removable?: (key: string) => boolean;
  /** Captures kept with a saved expense: why one is not shown whole (decision of the import, point 35). None during an import. */
  readonly missing?: (key: string) => MissingCapture | undefined;
}

interface CaptureViewingProps {
  readonly view: GroupView;
  /** The members checked, those the sheet of a line offers. */
  readonly members: readonly Member[];
  readonly shortName: (id: MemberId) => string;
  readonly state: FormState;
  readonly dispatch: (action: TicketAction) => void;
  readonly receipt: ViewerReceipt;
  /** The day against which a day read is said, its year only when another. */
  readonly today: string;
  /** The capture it opens on, by its rank in the band, from 0. */
  readonly start: number;
  /** Opened from the sheet of a line, over it: nothing to touch, the sheet holding a line by its rank, which a reading would change. */
  readonly readOnly: boolean;
  readonly onClosed: () => void;
}

/**
 * The viewer of the captures of an import (decision of the import, point 23), with the sheet of the separate amount a line of its list opens,
 * over it, and closed back to it.
 */
export function CaptureViewing({
  view,
  members,
  shortName,
  state,
  dispatch,
  receipt,
  today,
  start,
  readOnly,
  onClosed,
}: CaptureViewingProps): ReactNode {
  const [open, setOpen] = useState<OpenItem>();
  return (
    <>
      <CaptureViewer
        receipt={receipt}
        state={state}
        today={today}
        start={start}
        {...(readOnly
          ? {}
          : {
              onLine: (index: number, opener: HTMLElement) => {
                const item = state.items[index];
                if (item === undefined) {
                  return;
                }
                // A read line opened is retouched, as from the list.
                if (item.read !== undefined) {
                  dispatch({ type: 'openItem', index });
                }
                setOpen({ index, draft: item, opener });
              },
              ...(receipt.onRemove === undefined ? {} : { onRemove: receipt.onRemove }),
            })}
        onClosed={onClosed}
      />
      {open === undefined ? null : (
        <LineSheet
          view={view}
          members={members}
          shortName={shortName}
          state={state}
          dispatch={dispatch}
          open={open}
          receipt={receipt}
          onClosed={() => {
            setOpen(undefined);
          }}
        />
      )}
    </>
  );
}

interface CaptureViewerProps {
  readonly receipt: Omit<ViewerReceipt, 'onRemove'>;
  readonly state: FormState;
  readonly today: string;
  readonly start: number;
  /** A line of the list touched: the separate amount it opens, by its rank; none, the list cannot be touched. */
  readonly onLine?: (index: number, opener: HTMLElement) => void;
  /** None, no capture can be taken out. */
  readonly onRemove?: (key: string) => void;
  readonly onClosed: () => void;
}

/**
 * The viewer of the captures, on the whole screen, a native modal dialog opened as it mounts: one capture at a time, slid from one to the next by
 * the browser's own scrolling, each at the screen's width, its rows framed by what they were read as, and under it what was read, in the same
 * colours.
 */
function CaptureViewer({ receipt, state, today, start, onLine, onRemove, onClosed }: CaptureViewerProps): ReactNode {
  const { captures, picture, missing } = receipt;
  const removable = (key: string | undefined) => onRemove !== undefined && key !== undefined && (receipt.removable?.(key) ?? true);
  const dialog = useRef<HTMLDialogElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const list = captures.captures;
  const count = list.length;
  const [current, setCurrent] = useState(start);
  const shown = Math.max(0, Math.min(current, count - 1));
  // The capture to show once the slides have changed, after one was taken out.
  const after = useRef<number>(undefined);
  const [removing, setRemoving] = useState<string>();
  const go = (index: number, smooth: boolean) => {
    const element = track.current;
    if (element !== null) {
      element.scrollTo({ left: index * element.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
    }
    setCurrent(index);
  };

  // Opened before the track is placed below: a closed dialog is not laid out, its track would be 0 wide.
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  // On the capture touched as it opens, and on the one before a capture taken out; never animated.
  const first = useRef(start);
  useLayoutEffect(() => {
    const index = after.current ?? first.current;
    after.current = undefined;
    const element = track.current;
    if (element !== null) {
      element.scrollLeft = index * element.clientWidth;
    }
    setCurrent(index);
  }, [count]);
  // The last capture taken out, the expense is a plain one: nothing left to show.
  useEffect(() => {
    if (count === 0) {
      dialog.current?.close();
    }
  }, [count]);

  // Captures kept are never read again, their lines there to touch; those added wait for the order read on them all.
  const ready = readyToSplit(captures);
  // The sheet beside the viewer, not in it: React would carry its `close` up to the viewer's.
  return createPortal(
    <>
      <dialog
        ref={dialog}
        className={styles.viewer}
        aria-labelledby={titleId}
        onClose={onClosed}
        tabIndex={-1}
        onKeyDown={(event) => {
          const next = event.key === 'ArrowRight' ? shown + 1 : event.key === 'ArrowLeft' ? shown - 1 : undefined;
          if (next === undefined || next < 0 || next >= count) {
            return;
          }
          // The capture left goes inert: a focus left in it would drop to the page, out of reach of the arrows.
          if (track.current?.contains(document.activeElement) === true) {
            dialog.current?.focus();
          }
          go(next, true);
        }}
      >
        <header className={styles.bar}>
          <button
            className={styles.barButton}
            type="button"
            aria-label={m.form_close()}
            onClick={() => {
              dialog.current?.close();
            }}
          >
            <CloseIcon />
          </button>
          <div className={styles.heading}>
            <h1 id={titleId} className={styles.title}>
              {m.viewer_title({ rank: String(shown + 1), count: String(count) })}
            </h1>
            <div className={styles.dots}>
              {list.map((capture, index) => (
                <button
                  key={capture.key}
                  className={styles.dot}
                  type="button"
                  aria-label={m.viewer_go({ rank: String(index + 1) })}
                  aria-current={index === shown}
                  onClick={() => {
                    go(index, true);
                  }}
                />
              ))}
            </div>
          </div>
          {!removable(list[shown]?.key) ? (
            // Keeps the title in the middle when no capture can be taken out.
            <span className={styles.barButton} />
          ) : (
            <button
              className={styles.barButton}
              type="button"
              aria-label={m.ticket_remove({ rank: String(shown + 1) })}
              onClick={() => {
                setRemoving(list[shown]?.key);
              }}
            >
              <TrashIcon />
            </button>
          )}
        </header>
        <div
          ref={track}
          className={styles.track}
          onScroll={(event) => {
            const { scrollLeft, clientWidth } = event.currentTarget;
            if (clientWidth > 0) {
              setCurrent(Math.round(scrollLeft / clientWidth));
            }
          }}
        >
          {list.map((capture, index) => {
            const position = captures.readingKeys.indexOf(capture.key);
            const { reading } = captures;
            const shownView =
              reading === undefined || position < 0 ? undefined : captureView(state, reading, { captures: captures.readingKeys, capture: position });
            return (
              <Slide
                key={capture.key}
                capture={capture}
                rank={index + 1}
                url={picture(capture.key)}
                rows={position < 0 ? [] : (reading?.captures[position]?.rows ?? [])}
                view={shownView}
                missing={missing?.(capture.key)}
                today={today}
                active={index === shown}
                // While the order is read again, the lines wait: a reading changes the ranks the sheet holds.
                {...(onLine === undefined || !ready ? {} : { onLine })}
                {...(!removable(capture.key)
                  ? {}
                  : {
                      onRemove: () => {
                        setRemoving(capture.key);
                      },
                    })}
              />
            );
          })}
        </div>
      </dialog>
      {removing === undefined || onRemove === undefined ? null : (
        <RemovalSheet
          state={state}
          capture={removing}
          rank={list.findIndex((capture) => capture.key === removing) + 1}
          last={count === 1}
          onRemove={() => {
            after.current = Math.max(0, list.findIndex((capture) => capture.key === removing) - 1);
            onRemove(removing);
          }}
          onClosed={() => {
            setRemoving(undefined);
          }}
        />
      )}
    </>,
    document.body,
  );
}

/** The groups of the list under a capture, in their order. */
const GROUPS: readonly FrameKind[] = ['info', 'alreadyRead', 'dish', 'fee', 'discount', 'sum'];

const groupText: Record<FrameKind, () => string> = {
  dish: m.viewer_dishes,
  fee: m.viewer_fee,
  discount: m.viewer_discounts,
  sum: m.viewer_sum,
  info: m.viewer_info,
  alreadyRead: m.viewer_already_read,
};

/** One capture: its picture at the screen's width, scrolled down when taller, its rows framed, and what was read, grouped under the colour of its frame. */
function Slide({
  capture,
  rank,
  url,
  rows,
  view,
  missing,
  today,
  active,
  onLine,
  onRemove,
}: {
  readonly capture: TicketCapture;
  readonly rank: number;
  readonly url: string | undefined;
  readonly rows: readonly ReceiptRow[];
  readonly view: CaptureView | undefined;
  /** A kept capture not shown whole: why, in place of its picture. */
  readonly missing: MissingCapture | undefined;
  readonly today: string;
  /** The capture shown: the others are out of reach of the focus and of a reader of the screen. */
  readonly active: boolean;
  readonly onLine?: (index: number, opener: HTMLElement) => void;
  /** Asks to take the capture out: offered beside a capture lost for good. */
  readonly onRemove?: () => void;
}) {
  const { ocr } = capture;
  const frames = view?.frames ?? [];
  const lines = view?.lines ?? [];
  const shown = url !== undefined && ocr !== undefined;
  return (
    <section className={styles.slide} aria-label={m.ticket_capture({ rank: String(rank) })} inert={!active}>
      <div className={styles.picture}>
        {!shown ? (
          missing === undefined ? null : (
            <Absent missing={missing} {...(onRemove === undefined ? {} : { onRemove })} />
          )
        ) : (
          <svg
            className={styles.image}
            viewBox={`0 0 ${String(ocr.width)} ${String(ocr.height)}`}
            role="img"
            aria-label={m.ticket_capture({ rank: String(rank) })}
          >
            <image href={url} width={ocr.width} height={ocr.height} />
            {frames.map((frame) => {
              const { box } = frame;
              const line = box.y1 - box.y0;
              const pad = line * 0.3;
              // The options printed under a dish, outside its box, framed with it.
              const options = rows[frame.row]?.options?.length ?? 0;
              const bottom = Math.min(ocr.height, box.y1 + pad + line * options * 1.6 + (options > 0 ? line / 2 : 0));
              const top = Math.max(0, box.y0 - pad);
              // Wider than high: the box of a row ends on its first and last letters.
              const side = line * 0.5;
              const left = Math.max(0, box.x0 - side);
              return (
                <rect
                  key={frame.row}
                  className={styles.frame}
                  data-kind={frame.kind}
                  x={left}
                  y={top}
                  width={Math.min(ocr.width, box.x1 + side) - left}
                  height={bottom - top}
                  rx={pad}
                />
              );
            })}
          </svg>
        )}
      </div>
      {/* The list of a reading not on this phone says nothing. */}
      {view === undefined && missing !== undefined ? null : (
        <div className={styles.panel} role="group" aria-label={m.ticket_read_on({ rank: String(rank) })}>
          {view === undefined ? null : lines.length === 0 ? (
            <p className={styles.nothing}>{m.viewer_nothing()}</p>
          ) : (
            GROUPS.map((kind) => {
              const group = lines.filter((line) => frameKind(line.role, line.alreadyRead) === kind);
              return group.length === 0 ? null : (
                <LineGroup key={kind} kind={kind} lines={group} view={view} today={today} {...(onLine === undefined ? {} : { onLine })} />
              );
            })
          )}
        </div>
      )}
    </section>
  );
}

/**
 * In place of the picture of a kept capture not shown (decision of the import, point 35): « Visible une fois en ligne », « Capture introuvable »,
 * « Capture illisible »; lost for good, the way to take it out.
 */
function Absent({ missing, onRemove }: { readonly missing: MissingCapture; readonly onRemove?: () => void }) {
  const lasting = missing.absence === 'lasting';
  return (
    <div className={styles.absent}>
      <p className={styles.absentTitle}>
        {missing.problem === 'offline' ? m.viewer_offline() : missing.problem === 'notFound' ? m.viewer_not_found() : m.viewer_unreadable()}
      </p>
      {missing.problem === 'notFound' && !lasting ? <p className={styles.absentText}>{m.viewer_not_found_yet()}</p> : null}
      {/* « Retire-la » only where it can be: another capture may hold its removal back. */}
      {lasting && onRemove !== undefined ? (
        <>
          <p className={styles.absentText}>{m.viewer_lost()}</p>
          <button className={`${layout.link ?? ''} ${styles.absentRemove ?? ''}`} type="button" onClick={onRemove}>
            {m.viewer_remove_confirm()}
          </button>
        </>
      ) : null}
    </div>
  );
}

/**
 * The lines read as one kind, under its colour and its name: the restaurant, the number and the day on one line, anything else a line each; beside
 * the total, how far the lines are from it.
 */
function LineGroup({
  kind,
  lines,
  view,
  today,
  onLine,
}: {
  readonly kind: FrameKind;
  readonly lines: readonly ViewerLine[];
  readonly view: CaptureView;
  readonly today: string;
  readonly onLine?: (index: number, opener: HTMLElement) => void;
}) {
  const titleId = useId();
  return (
    <div className={styles.group}>
      <div className={styles.groupHead}>
        <span className={styles.swatch} data-kind={kind} aria-hidden="true" />
        <h2 id={titleId} className={styles.groupTitle}>
          {groupText[kind]()}
        </h2>
        {kind === 'sum' ? <TotalGap check={view.check} /> : null}
      </div>
      {kind === 'info' ? (
        <p className={styles.infos}>{lines.map((line) => lineLabel(line, today)).join(' · ')}</p>
      ) : (
        <ul className={styles.lines} aria-labelledby={titleId}>
          {lines.map((line) => (
            <li key={line.row}>
              <Line line={line} today={today} {...(onLine === undefined ? {} : { onLine })} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The total when the lines do not land on it: « 6,00 € de trop » in red, « il manque 4,50 € ». */
function TotalGap({ check }: { readonly check: CaptureView['check'] }) {
  if (check?.state !== 'excess' && check?.state !== 'missing') {
    return null;
  }
  const said = { amount: formatCents(check.cents) };
  return (
    <span className={styles.gap} data-kind={check.state}>
      {check.state === 'excess' ? m.viewer_excess(said) : m.viewer_missing(said)}
    </span>
  );
}

/** What a line says: a day in a few letters, a number as the receipt names it, anything else as the form or the receipt says it. */
function lineLabel(line: ViewerLine, today: string): string {
  if (line.day !== undefined) {
    return compactDay(line.day, today);
  }
  return line.role === 'orderNumber' ? m.viewer_order_number({ number: line.label }) : line.label;
}

/** A line of the list: its label, a grey word when it serves, its amount; touched, the separate amount it gives. */
function Line({
  line,
  today,
  onLine,
}: {
  readonly line: ViewerLine;
  readonly today: string;
  readonly onLine?: (index: number, opener: HTMLElement) => void;
}) {
  const kind = frameKind(line.role, line.alreadyRead);
  const hint = line.alreadyRead
    ? m.viewer_counted_once()
    : line.units === undefined
      ? undefined
      : line.units.each === undefined
        ? m.viewer_lines({ count: String(line.units.count) })
        : m.viewer_units({ count: String(line.units.count), each: formatCents(line.units.each) });
  const content = (
    <>
      <span className={styles.lineBody}>
        <span className={styles.lineText}>
          <span className={styles.lineLabel}>{lineLabel(line, today)}</span>
          {hint === undefined ? null : <span className={styles.lineHint}>{hint}</span>}
          {line.role === 'discount' && line.alreadyRead ? <span className={styles.discountTag}>{m.operation_discount()}</span> : null}
        </span>
        {line.description === undefined ? null : <span className={styles.lineDescription}>{line.description}</span>}
      </span>
      {line.amount === undefined ? null : (
        <span className={styles.lineAmount} data-kind={kind}>
          {formatCents(line.amount)}
        </span>
      )}
    </>
  );
  const [item] = line.items;
  return item === undefined || onLine === undefined ? (
    <div className={styles.line} data-kind={kind}>
      {content}
    </div>
  ) : (
    <button
      className={styles.line}
      data-kind={kind}
      type="button"
      onClick={(event) => {
        onLine(item, event.currentTarget);
      }}
    >
      {content}
    </button>
  );
}

/**
 * « Retirer la capture 2 ? » (decision of the import, point 23): the read lines seen on that capture only, which leave with it, and their amount,
 * which goes to the rest; the last capture, the expense goes back to a plain one.
 */
function RemovalSheet({
  state,
  capture,
  rank,
  last,
  onRemove,
  onClosed,
}: {
  readonly state: FormState;
  readonly capture: string;
  readonly rank: number;
  readonly last: boolean;
  readonly onRemove: () => void;
  readonly onClosed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const { lines, toRest } = captureRemoval(state, capture);
  const toPay = lines.filter((line) => line.list !== 'discounts').length;
  return (
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <h2 id={titleId} className={sheet.sheetTitle}>
          {m.viewer_remove_title({ rank: String(rank) })}
        </h2>
        {lines.length === 0 ? (
          <p className={styles.text}>{m.viewer_remove_none()}</p>
        ) : (
          <>
            <p className={styles.text}>{m.viewer_remove_lines()}</p>
            <ul className={styles.leaving}>
              {lines.map((line) => (
                <li key={line.items.join()} className={styles.leavingLine}>
                  <span className={styles.lineLabel}>
                    {line.label.trim() === '' ? m.operation_item_unnamed() : line.label}
                    {line.list === 'discounts' ? <span className={styles.discountTag}>{m.operation_discount()}</span> : null}
                  </span>
                  <span className={styles.lineAmount} data-kind={line.list === 'discounts' ? 'discount' : undefined}>
                    {formatCents(line.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {toRest > 0 ? (
          <p className={styles.text}>{(toPay === 1 ? m.viewer_remove_rest_one : m.viewer_remove_rest)({ amount: formatCents(toRest) })}</p>
        ) : null}
        {last ? <p className={styles.note}>{m.viewer_remove_last()}</p> : null}
        <button
          className={styles.danger}
          type="button"
          onClick={() => {
            onRemove();
            dialog.current?.close();
          }}
        >
          {m.viewer_remove_confirm()}
        </button>
        <button
          className={styles.cancel}
          type="button"
          onClick={() => {
            dialog.current?.close();
          }}
        >
          {m.remove_cancel()}
        </button>
      </div>
    </dialog>
  );
}
