import { MAX_ENTRY_ITEMS, MAX_RECEIPT_CAPTURES, type TotalCheck } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { addedNote, keptAfterAdding } from '../model/captureViewer.ts';
import { formatCents } from '../model/money.ts';
import { type FormState, typedOf } from '../model/operationForm.ts';
import { type OrderName, type ReadPlace, readyToSplit, type TicketBand as Band, ticketBand, type TicketCaptures } from '../model/ticketCaptures.ts';
import { keptNote, totalBanner } from '../model/ticketImport.ts';
import { CloseIcon } from './FormFrame.tsx';
import layout from './Layout.module.css';
import styles from './TicketBand.module.css';
import type { MissingCapture } from './useKeptCaptures.ts';
import { joinNames } from './view.ts';

/** What both bands show of the captures: their pictures, in their order, and what the expense will keep of them. */
interface Pictures {
  readonly captures: TicketCaptures;
  readonly picture: (key: string) => string | undefined;
  /** Whether the instance keeps images, those of the captures with them. */
  readonly photos: boolean;
}

/** A capture of the band touched: the viewer opens on it, by its rank in the band, from 0. */
type OnView = (capture: number) => void;

/** Captures nothing was recognized on, taken out: « 1 capture non valide, pas gardée. ». */
const invalidNote = (count: number) => (count === 1 ? m.ticket_invalid_some_one() : m.ticket_invalid_some({ count: String(count) }));

/**
 * « Remplir depuis un ticket », at the top of a new expense before any capture is chosen (decision of the import, point 1): it opens the gallery, in
 * the touch itself, without which Safari does not open it.
 */
export function ReceiptCard({ onOpen }: { readonly onOpen: () => void }): ReactNode {
  return (
    <button className={styles.card} type="button" onClick={onOpen}>
      <svg
        className={styles.cardIcon}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
        <path d="M9 8h6M9 12h6" />
      </svg>
      <span className={styles.text}>
        <span className={styles.title}>{m.ticket_card()}</span> <span className={styles.hint}>{m.ticket_card_hint()}</span>
      </span>
    </button>
  );
}

interface ExpenseBandProps extends Pictures {
  readonly state: FormState;
  /** Opens the gallery for one more capture. */
  readonly onAdd: () => void;
  readonly onRemove: (key: string) => void;
  /** Closes the message of a capture nothing was recognized on. */
  readonly onAcknowledge: () => void;
  /** « Continuer sans le ticket »: back to a plain expense, what was typed kept. */
  readonly onWithout: () => void;
  /** « Prendre Y »: the amount read in place of the one typed. */
  readonly onTakeAmount: () => void;
  /** Once the captures are read into one order. */
  readonly onView?: OnView;
}

/**
 * The band of the captures at the top of the expense's step (decision of the import, points 12 and 22): the reading under way, the
 * reader waiting for the network or failing, two orders mixed, or the captures read with what to check; nothing recognized, the band is its
 * message alone.
 */
export function ExpenseBand({
  captures,
  picture,
  photos,
  state,
  onAdd,
  onRemove,
  onAcknowledge,
  onWithout,
  onTakeAmount,
  onView,
}: ExpenseBandProps): ReactNode {
  const band = ticketBand(captures);
  if (band.kind === 'invalid') {
    return (
      <section className={`${styles.band ?? ''} ${styles.warning ?? ''}`} role="alert">
        <WarningIcon />
        <p className={styles.text}>
          <strong className={styles.title}>{m.ticket_invalid()}</strong>
          <span className={styles.hint}>{m.ticket_invalid_kept()}</span>
        </p>
        <button className={styles.ok} type="button" onClick={onAcknowledge}>
          {m.ticket_invalid_ok()}
        </button>
      </section>
    );
  }
  if (band.kind === 'severalOrders') {
    return (
      <>
        <section className={styles.band} aria-label={m.ticket_paused()}>
          <ul className={styles.large}>
            {captures.captures.map((capture, index) => (
              <li key={capture.key} className={styles.largeItem}>
                <Thumbnail url={picture(capture.key)} rank={index + 1} />
                {/* No cross on a capture the expense keeps: it is of the order saved, the other order being the one added. */}
                {captures.kept?.includes(capture.key) === true ? null : (
                  <button
                    className={styles.remove}
                    type="button"
                    aria-label={m.ticket_remove({ rank: String(index + 1) })}
                    onClick={() => {
                      onRemove(capture.key);
                    }}
                  >
                    <CloseIcon />
                  </button>
                )}
              </li>
            ))}
            <li>
              <button className={styles.addTile} type="button" aria-label={m.ticket_add_label()} onClick={onAdd}>
                <span aria-hidden="true">+</span>
              </button>
            </li>
          </ul>
          <p className={styles.text}>
            <strong className={styles.title}>{m.ticket_paused()}</strong>
            <span className={styles.hint}>
              {m.ticket_paused_count({ captures: String(captures.captures.length), orders: String(band.orders.length) })}
            </span>
          </p>
        </section>
        <section className={styles.several} role="alert">
          <p className={styles.severalTitle}>
            <WarningIcon />
            {m.ticket_several({ count: String(band.orders.length) })}
          </p>
          <p className={styles.severalText}>{m.ticket_several_text({ orders: ordersText(band.orders) })}</p>
          {captures.kept === undefined ? <Without captures={captures} onWithout={onWithout} /> : null}
        </section>
      </>
    );
  }
  const stopped = band.kind === 'offline' || band.kind === 'failed';
  return (
    <section className={`${styles.band ?? ''} ${stopped ? (styles.warning ?? '') : ''}`} aria-live="polite" aria-label={headline(band)}>
      <Thumbnails captures={captures} picture={picture} {...(onView !== undefined && readyToSplit(captures) ? { onView } : {})} />
      <div className={styles.text}>
        <strong className={styles.title}>{headline(band)}</strong>
        <ExpenseHint band={band} captures={captures} photos={photos} state={state} onWithout={onWithout} onTakeAmount={onTakeAmount} />
      </div>
      {band.kind === 'read' ? (
        <button className={styles.add} type="button" aria-label={m.ticket_add_label()} onClick={onAdd}>
          <span aria-hidden="true">+ </span>
          {m.ticket_add()}
        </button>
      ) : null}
    </section>
  );
}

function headline(band: Exclude<Band, { kind: 'invalid' | 'severalOrders' }>): string {
  switch (band.kind) {
    case 'offline':
      return band.count === 1 ? m.ticket_offline_one() : m.ticket_offline({ count: String(band.count) });
    case 'failed':
      return m.ticket_failed();
    case 'preparing':
      return m.ticket_preparing();
    case 'reading':
      return m.ticket_reading({ current: String(band.current), total: String(band.total) });
    case 'read':
      return band.count === 1 ? m.ticket_read_one() : m.ticket_read({ count: String(band.count) });
  }
}

/** Under the headline: what to do, or why the reading stopped and the way out; a capture taken out, invalid or with lines, said once. */
function ExpenseHint({
  band,
  captures,
  photos,
  state,
  onWithout,
  onTakeAmount,
}: {
  readonly band: Exclude<Band, { kind: 'invalid' | 'severalOrders' }>;
  readonly captures: TicketCaptures;
  readonly photos: boolean;
  readonly state: FormState;
  readonly onWithout: () => void;
  readonly onTakeAmount: () => void;
}) {
  if (band.kind === 'offline' || band.kind === 'failed') {
    return (
      <>
        <span className={styles.hint}>{band.kind === 'offline' ? m.ticket_offline_reason() : m.ticket_failed_reason()}</span>
        <Without captures={captures} onWithout={onWithout} />
      </>
    );
  }
  // The receipt is no type to leave: an import is let go from its band, whatever the reading has come to (decision of the import, point 29).
  const without = captures.kept === undefined ? <Without captures={captures} onWithout={onWithout} /> : null;
  if (band.kind === 'preparing' || band.kind === 'reading') {
    const done = band.kind === 'reading' ? (band.current - 1) / band.total : 0;
    return (
      <>
        <progress className={styles.progress} max={1} value={done} aria-hidden="true" />
        {without}
      </>
    );
  }
  const notes = [
    ...(captures.invalid === 0 ? [] : [invalidNote(captures.invalid)]),
    ...(captures.removedLines === 0
      ? []
      : [captures.removedLines === 1 ? m.ticket_removed_one() : m.ticket_removed({ count: String(captures.removedLines) })]),
  ];
  // Every line counts against the ceiling, those typed by hand and kept by the reading too, as at the saving.
  const lines = state.items.length;
  return (
    <>
      <span className={styles.hint}>
        {lines > MAX_ENTRY_ITEMS ? m.ticket_too_many({ count: String(lines), max: String(MAX_ENTRY_ITEMS) }) : m.ticket_check()}
      </span>
      {notes.map((note) => (
        <span key={note} className={styles.hint}>
          {note}
        </span>
      ))}
      <KeptNotes captures={captures} photos={photos} state={state} />
      <AmountDiffers state={state} onTakeAmount={onTakeAmount} />
      {without}
    </>
  );
}

/** The way out of the captures: back to a plain expense; for captures added to a saved expense, them out, the expense staying as it was. */
function Without({ captures, onWithout }: { readonly captures: TicketCaptures; readonly onWithout: () => void }) {
  return (
    <button className={`${layout.link ?? ''} ${styles.without ?? ''}`} type="button" onClick={onWithout}>
      {captures.kept === undefined ? m.ticket_without() : m.ticket_cancel_add()}
    </button>
  );
}

/** The amount typed against the one read (decision of the import, point 27): « Montant tapé 60,00 €, le ticket dit 65,18 € », with « Prendre ». */
function AmountDiffers({ state, onTakeAmount }: { readonly state: FormState; readonly onTakeAmount: () => void }) {
  const amount = totalBanner(state)?.amount;
  return amount?.kind === 'differs' ? (
    <span className={styles.differs}>
      {amount.typed === undefined
        ? m.ticket_amount_missing({ read: formatCents(amount.read) })
        : m.ticket_amount_differs({ typed: formatCents(amount.typed), read: formatCents(amount.read) })}{' '}
      <button className={layout.link} type="button" onClick={onTakeAmount}>
        {m.ticket_take({ amount: formatCents(amount.read) })}
      </button>
    </span>
  ) : null;
}

/** Several orders by their names: « A et B », « A, B et C ». */
function ordersText(orders: readonly OrderName[]): string {
  const names = orders.map((order) => {
    switch (order.kind) {
      case 'title':
        return order.title;
      case 'number':
        return m.ticket_order_number({ number: order.number });
      case 'total':
        return m.ticket_order_total({ amount: formatCents(order.total) });
      case 'unnamed':
        return m.ticket_order_unnamed();
    }
  });
  const last = names.pop() ?? '';
  const text = names.length === 0 ? last : m.ticket_and({ first: names.join(', '), last });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The band of the captures kept with a saved expense, at the top of « Modifier la dépense »: their pictures, each opening the viewer, how many
 * are kept, and those this phone cannot show, for a while or for good (decision of the import, point 35).
 */
export function KeptBand({
  captures,
  picture,
  missing,
  removable,
  onView,
  onAdd,
}: Omit<Pictures, 'photos'> & {
  readonly missing: (key: string) => MissingCapture | undefined;
  /** Whether a capture can be taken out now: « à retirer » only then. */
  readonly removable: boolean;
  readonly onView: OnView;
  /**
   * Opens the gallery for one more capture (decision of the import, point 20); `null` while it is refused, a capture kept that may still come
   * being needed to read the new one with it (point 35); none, no capture can be added.
   */
  readonly onAdd?: (() => void) | null;
}): ReactNode {
  const count = captures.captures.length;
  const absent = captures.captures.flatMap((capture) => {
    const why = missing(capture.key);
    return why === undefined ? [] : [why];
  });
  const offline = absent.filter((why) => why.problem === 'offline').length;
  // Not found a moment ago: sent from another phone, it comes within minutes, asked again meanwhile.
  const coming = absent.filter((why) => why.problem === 'notFound' && why.absence === 'passing').length;
  const lasting = absent.filter((why) => why.absence === 'lasting').length;
  const title = count === 1 ? m.saved_captures_one() : m.saved_captures({ count: String(count) });
  return (
    <section className={styles.band} aria-label={title}>
      <Thumbnails captures={captures} picture={picture} onView={onView} />
      <p className={styles.text}>
        <strong className={styles.title}>{title}</strong>
        <span className={styles.hint}>{count === 1 ? m.saved_captures_kept_one() : m.saved_captures_kept()}</span>
        {offline === 0 ? null : (
          <span className={styles.hint}>{offline === 1 ? m.saved_captures_offline_one() : m.saved_captures_offline({ count: String(offline) })}</span>
        )}
        {coming === 0 ? null : (
          <span className={styles.hint}>{coming === 1 ? m.saved_captures_coming_one() : m.saved_captures_coming({ count: String(coming) })}</span>
        )}
        {lasting === 0 ? null : (
          <span className={styles.hint}>
            {removable
              ? lasting === 1
                ? m.saved_captures_lost_one()
                : m.saved_captures_lost({ count: String(lasting) })
              : lasting === 1
                ? m.saved_captures_gone_one()
                : m.saved_captures_gone({ count: String(lasting) })}
          </span>
        )}
        {onAdd === null ? <span className={styles.hint}>{m.saved_captures_add_later()}</span> : null}
      </p>
      {onAdd === undefined || onAdd === null ? null : (
        <button className={styles.add} type="button" aria-label={m.ticket_add_label()} onClick={onAdd}>
          <span aria-hidden="true">+ </span>
          {m.ticket_add()}
        </button>
      )}
    </section>
  );
}

interface SplitBandProps extends Pictures {
  readonly state: FormState;
  /** Opens the gallery for one more capture, read into the order already there; none, no tile to add one. */
  readonly onAdd?: () => void;
  readonly onView: OnView;
  /** « Prendre Y », the amount read in place of the one typed, once captures are added to a saved expense: their reading is done on this step. */
  readonly onTakeAmount?: () => void;
  /** « Corrige l'écart avant d'ajouter », once a save was tried with lines above the amount. */
  readonly gapError: boolean;
  readonly errorId: string;
}

/**
 * The band of the captures at the top of the split's step (decision of the import, point 22): the tile that adds a capture, and the state of the
 * total, the lines to pay against the amount of the expense, which an excess forbids to save and a shortfall leaves to the rest.
 */
export function SplitBand({ captures, picture, photos, state, onAdd, onView, onTakeAmount, gapError, errorId }: SplitBandProps): ReactNode {
  const banner = totalBanner(state);
  if (banner === undefined) {
    return null;
  }
  const count = captures.captures.length;
  const label = count === 1 ? m.ticket_captures_one() : m.ticket_captures({ count: String(count) });
  const { check, toPay, typed } = banner;
  const gap = (banner.amount.kind === 'receipt' ? m.ticket_split_gap_receipt : m.ticket_split_gap_entered)({
    sum: formatCents(toPay),
    amount: formatCents(typed ?? 0),
  });
  // The rest is shared by the members without an amount typed; with none, or on an expense to complete, it goes to no one, which the heading says, and the band compares the sums.
  const sharing = state.mode === 'amounts' ? state.checked.filter((member) => typedOf(state, member) === '').length : state.checked.length;
  const rest =
    sharing === 0 || state.toComplete === true
      ? gap
      : sharing > 1
        ? m.ticket_split_missing_hint({ count: String(sharing) })
        : m.ticket_split_missing_hint_one();
  const [title, hint] = splitTexts(check, label, typed ?? 0, gap, rest);
  // « Montant tapé 55,20 €, le ticket dit 65,18 € » with « Prendre » says the gap already: its sums are not said twice.
  const differs = onTakeAmount !== undefined && banner.amount.kind === 'differs';
  return (
    <div className={styles.split}>
      <section className={styles.band} data-gap={check.state === 'excess'} data-invalid={gapError} aria-label={title}>
        <Thumbnails captures={captures} picture={picture} onView={onView} />
        {onAdd === undefined ? null : (
          <button className={`${styles.addTile ?? ''} ${styles.smallTile ?? ''}`} type="button" aria-label={m.ticket_add_label()} onClick={onAdd}>
            <span aria-hidden="true">+</span>
          </button>
        )}
        <p className={styles.text}>
          <strong className={`${styles.title ?? ''} ${check.state === 'excess' ? (styles.excess ?? '') : ''}`}>{title}</strong>
          {differs && hint === gap ? null : <span className={styles.hint}>{hint}</span>}
          {captures.invalid === 0 ? null : <span className={styles.hint}>{invalidNote(captures.invalid)}</span>}
          <KeptNotes captures={captures} photos={photos} state={state} />
          {onTakeAmount === undefined ? null : <AmountDiffers state={state} onTakeAmount={onTakeAmount} />}
        </p>
      </section>
      {gapError ? (
        <p id={errorId} className={`${layout.error ?? ''} ${styles.gapError ?? ''}`}>
          {m.ticket_fix_gap()}
        </p>
      ) : null}
    </div>
  );
}

function splitTexts(check: TotalCheck, label: string, typed: number, gap: string, rest: string): readonly [string, string] {
  switch (check.state) {
    case 'checked':
      return [m.ticket_split_checked({ captures: label }), m.ticket_split_checked_hint({ amount: formatCents(typed) })];
    case 'excess':
      return [m.ticket_split_excess({ captures: label, amount: formatCents(check.cents) }), gap];
    case 'missing':
      return [m.ticket_split_missing({ captures: label, amount: formatCents(check.cents) }), rest];
    case 'unchecked':
      return [m.ticket_split_unchecked({ captures: label }), m.ticket_split_unchecked_hint()];
  }
}

/**
 * What the expense will keep of its captures, once read into one order: nothing on an instance without images, else how many, those that bring
 * nothing new and those past ten (decision of the import, points 13 and 21); never a promise the instance does not keep. On a saved expense, only
 * once captures are added: what they brought, and what it will keep of them all, those kept before included (point 19).
 */
function KeptNotes({ captures, photos, state }: { readonly captures: TicketCaptures; readonly photos: boolean; readonly state: FormState }) {
  const { reading } = captures;
  if (reading?.kind !== 'order') {
    return null;
  }
  const note = captures.kept === undefined ? keptNote(reading, photos) : keptAfterAdding(captures);
  if (note === undefined) {
    return null;
  }
  const lines: string[] = [];
  const added = addedNote(state, captures);
  if (added !== undefined && added.lines > 0) {
    const brought = added.lines === 1 ? m.ticket_added_lines_one() : m.ticket_added_lines({ count: String(added.lines) });
    const [rank] = added.ranks;
    lines.push(
      added.ranks.length === 1
        ? m.ticket_added_one({ rank: String(rank), lines: brought })
        : m.ticket_added({ ranks: joinNames(added.ranks.map(String)), lines: brought }),
    );
  }
  if (note.kind === 'disabled') {
    lines.push(note.count === 1 ? m.ticket_kept_disabled_one() : m.ticket_kept_disabled());
  } else {
    lines.push(note.kept === 0 ? m.ticket_kept_none() : note.kept === 1 ? m.ticket_kept_one() : m.ticket_kept({ count: String(note.kept) }));
    if (note.useless.length > 0) {
      const [rank] = note.useless;
      lines.push(
        note.useless.length === 1 ? m.ticket_useless_one({ rank: String(rank) }) : m.ticket_useless({ ranks: joinNames(note.useless.map(String)) }),
      );
    }
    if (note.overCap > 0) {
      lines.push(
        (note.overCap === 1 ? m.ticket_over_cap_one : m.ticket_over_cap)({ count: String(note.overCap), max: String(MAX_RECEIPT_CAPTURES) }),
      );
    }
  }
  return lines.map((line) => (
    <span key={line} className={styles.hint}>
      {line}
    </span>
  ));
}

/**
 * In the sheet of a read line, where it was read: « Lu sur la capture 2 », and its row cut out of the capture, a little above it and the options
 * under it, the capture's whole width; « Voir la capture » opens the viewer on it.
 */
export function ReadOn({
  place,
  picture,
  onView,
}: {
  readonly place: ReadPlace;
  readonly picture: (key: string) => string | undefined;
  readonly onView?: OnView;
}): ReactNode {
  const [first = 1] = place.ranks;
  const ranks = place.ranks.map(String);
  const last = ranks.pop() ?? '';
  const url = place.row === undefined ? undefined : picture(place.row.capture);
  let cut: ReactNode = null;
  if (place.row !== undefined && url !== undefined) {
    const { box, options, width, height } = place.row;
    const line = box.y1 - box.y0;
    const top = Math.max(0, box.y0 - line / 2);
    const bottom = Math.min(height, box.y1 + line * (options * 1.6 + 0.5));
    cut = (
      <svg
        className={styles.readRow}
        viewBox={`0 ${String(top)} ${String(width)} ${String(bottom - top)}`}
        role="img"
        aria-label={m.ticket_read_row({ rank: String(first) })}
      >
        <image href={url} width={width} height={height} />
      </svg>
    );
  }
  return (
    <div className={styles.readOn}>
      <div className={styles.readOnHead}>
        <p className={styles.readOnLabel}>
          {ranks.length === 0
            ? m.ticket_read_on({ rank: last })
            : m.ticket_read_on_several({ ranks: m.ticket_and({ first: ranks.join(', '), last }) })}
        </p>
        {onView === undefined ? null : (
          <button
            className={`${layout.link ?? ''} ${styles.viewLink ?? ''}`}
            type="button"
            onClick={() => {
              onView(first - 1);
            }}
          >
            {m.ticket_view_capture()}
          </button>
        )}
      </div>
      {cut}
    </div>
  );
}

/** The captures in small, each a button that opens the viewer on it once there is one; otherwise out of a reader of the screen's way. */
function Thumbnails({ captures, picture, onView }: Omit<Pictures, 'photos'> & { readonly onView?: OnView }) {
  return (
    <ul className={styles.thumbnails} {...(onView === undefined ? { 'aria-hidden': true } : {})}>
      {captures.captures.map((capture, index) => (
        <li key={capture.key}>
          {onView === undefined ? (
            <Thumbnail url={picture(capture.key)} rank={index + 1} />
          ) : (
            <button
              className={styles.view}
              type="button"
              aria-label={m.ticket_view({ rank: String(index + 1) })}
              onClick={() => {
                onView(index);
              }}
            >
              <Thumbnail url={picture(capture.key)} rank={index + 1} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Thumbnail({ url, rank }: { readonly url: string | undefined; readonly rank: number }) {
  return url === undefined ? (
    <span className={styles.thumbnail} />
  ) : (
    <img className={styles.thumbnail} src={url} alt={m.ticket_capture({ rank: String(rank) })} />
  );
}

function WarningIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4M12 17v.5" />
    </svg>
  );
}
