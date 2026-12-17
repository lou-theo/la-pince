import type { Member, MemberId, TotalCheck } from '@la-pince/core';
import type { ReactNode } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { formReducer, type FormState, type ItemDraft, reachedByDiscounts, typedCents } from '../model/operationForm.ts';
import { readPlace, type TicketCaptures } from '../model/ticketCaptures.ts';
import { sheetCheck, type TicketAction } from '../model/ticketImport.ts';
import { ItemSheet } from './ItemSheet.tsx';
import { ReadOn } from './TicketBand.tsx';
import type { GroupView } from './view.ts';

/** The separate amount the sheet edits: its rank, none for a new one, and what the sheet opens with. */
export interface OpenItem {
  readonly index: number | undefined;
  readonly draft: ItemDraft;
  /** What takes the focus back once the sheet closes. */
  readonly opener: HTMLElement | null;
}

/** The captures of an import, for the sheet of a read line to say where it was read. */
export interface SheetReceipt {
  readonly captures: TicketCaptures;
  readonly picture: (key: string) => string | undefined;
}

interface LineSheetProps {
  readonly view: GroupView;
  /** The members checked, the only ones a separate amount can be for. */
  readonly members: readonly Member[];
  readonly shortName: (id: MemberId) => string;
  readonly state: FormState;
  readonly dispatch: (action: TicketAction) => void;
  readonly open: OpenItem;
  /** During an import: where a read line was read, and the total with the amount typed. */
  readonly receipt?: SheetReceipt;
  /** « Voir la capture »: opens the viewer on capture `capture` (its rank in the band, from 0), over the sheet; none from the viewer itself. */
  readonly onView?: (capture: number) => void;
  readonly onClosed: () => void;
}

/** The sheet of a separate amount of the split, from its list or from the viewer of a capture; « OK » puts it in the form. */
export function LineSheet({ view, members, shortName, state, dispatch, open, receipt, onView, onClosed }: LineSheetProps): ReactNode {
  return (
    <ItemSheet
      view={view}
      members={members}
      shortName={shortName}
      initial={open.draft}
      isNew={open.index === undefined}
      forNobody={state.toComplete === true}
      reached={(item) => reachedByDiscounts(formReducer(state, { type: 'item', index: open.index, item }))}
      {...(receipt === undefined
        ? {}
        : {
            check: (item: ItemDraft) => checkText(sheetCheck(state, open.index, item), item),
            ...readOn(receipt, open.draft, onView),
          })}
      onDone={(item) => {
        dispatch({ type: 'item', index: open.index, item });
      }}
      onClosed={() => {
        // Browsers give the focus back by themselves; a test environment may not, and the opener of a new separate amount stays in place.
        open.opener?.focus();
        onClosed();
      }}
    />
  );
}

/** What the sheet says of the total with its amount, « Avec 15,50 € : les lignes font le total. ». */
function checkText(check: TotalCheck | undefined, item: ItemDraft): string | undefined {
  const amount = formatCents(typedCents(item.amount) ?? 0);
  switch (check?.state) {
    case 'checked':
      return m.ticket_sheet_checked({ amount });
    case 'excess':
      return m.ticket_sheet_excess({ amount, gap: formatCents(check.cents) });
    case 'missing':
      return m.ticket_sheet_missing({ amount, gap: formatCents(check.cents) });
    case 'unchecked':
    case undefined:
      return undefined;
  }
}

/** Where a read line was read, for its sheet; nothing for a line typed by hand. */
function readOn(receipt: SheetReceipt, item: ItemDraft, onView: ((capture: number) => void) | undefined): { read?: ReactNode } {
  const place = item.read === undefined ? undefined : readPlace(receipt.captures, item.read);
  return place === undefined ? {} : { read: <ReadOn place={place} picture={receipt.picture} {...(onView === undefined ? {} : { onView })} /> };
}
