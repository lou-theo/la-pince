import type { Member, MemberId, SuggestionSources } from '@la-pince/core';
import { type ChangeEvent, type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearch } from 'wouter';

import { m } from '../i18n/paraglide/messages.js';
import { reimbursementHref } from '../model/back.ts';
import {
  captureAdding,
  captureRemovable,
  capturesKept,
  type KeptCapture,
  keptTicket,
  type SavedReceiptAction,
  withAdded,
} from '../model/captureViewer.ts';
import { localDay, shortDay } from '../model/dates.ts';
import { type EmojiRow, emojiRows, historyOf } from '../model/emojiPicker.ts';
import { selectionOrder } from '../model/members.ts';
import { centsToInput, formatCents } from '../model/money.ts';
import {
  type CoPayerError,
  discountsSum,
  eachShare,
  type FormAction,
  type FormErrors,
  type FormState,
  hasChanged,
  isCustomized,
  onlySplitErrors,
  payerRest,
  payersOf,
  payersTotal,
  reachedByDiscounts,
  typedSum,
  typedTotal,
} from '../model/operationForm.ts';
import { readyToSplit, type TicketCaptures } from '../model/ticketCaptures.ts';
import { capturesToKeep, paidLine, readLines, readLinesOn } from '../model/ticketImport.ts';
import { Avatar } from './Avatar.tsx';
import { CaptureViewing } from './CaptureViewer.tsx';
import { EmojiChoice } from './EmojiPicker.tsx';
import {
  amountError,
  Box,
  Case,
  CloseIcon,
  DateInput,
  Discard,
  FormBar,
  type FormSteps,
  invalid,
  labelled,
  QueueErrorLine,
  splitError,
  useOperationForm,
} from './FormFrame.tsx';
import layout from './Layout.module.css';
import sheet from './Me.module.css';
import { MemberGrid } from './MemberGrid.tsx';
import styles from './OperationForm.module.css';
import { ReimbursementSheet } from './ReimbursementSheet.tsx';
import split from './SplitStep.module.css';
import { SplitCard, SplitStep } from './SplitStep.tsx';
import { ExpenseTags, type TagForm, useTagForm } from './TagRow.tsx';
import { ExpenseBand, KeptBand } from './TicketBand.tsx';
import { type ChosenType, TypeSheet } from './TypeSheet.tsx';
import { useBackdropClose } from './useBackdropClose.ts';
import { type EmojiCatalogLoad, useEmojiCatalog } from './useEmojiCatalog.ts';
import { type KeptCaptures, type MissingCapture, useKeptCaptures } from './useKeptCaptures.ts';
import { useOnline } from './useOnline.ts';
import { useTicketReading } from './useTicketReading.ts';
import { type GroupView, joinNames, memberOf, payerNames } from './view.ts';

interface OperationFormProps {
  readonly view: GroupView;
  readonly initial: FormState;
  /** Whether the expense is already saved: the title, the button and the way back change. */
  readonly editing: boolean;
}

// The split's step is an entry of the history on the form's own address: the browser's back, the gesture of a phone and the arrow lead back to
// the expense's step with what was typed, the form staying mounted.
const SPLIT_STEP = 'etape=repartition';

/** What the entry of the split's step keeps in the history: the form's address, which a reload on that step goes back to. */
interface SplitEntry {
  readonly splitFrom: string;
}

function isSplitEntryOf(value: unknown, path: string): boolean {
  return typeof value === 'object' && value !== null && (value as Partial<SplitEntry>).splitFrom === path;
}

/** Goes back one entry of the history, once the browser has. */
function historyBack(): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener(
      'popstate',
      () => {
        resolve();
      },
      { once: true },
    );
    window.history.back();
  });
}

/**
 * Form of an expense, new or to modify, on the whole screen, in two steps: the expense and who shares it, saved at once in equal shares; then, if
 * asked, the split in amounts or in shares. Saved, it opens the expense's detail.
 */
export function OperationForm({ view, initial, editing }: OperationFormProps): ReactNode {
  const formRef = useRef<HTMLFormElement>(null);
  const [path, navigate] = useLocation();
  const splitStep = new URLSearchParams(useSearch()).get('etape') === 'repartition';
  const openSplitStep = () => {
    navigate(`${path}?${SPLIT_STEP}`, { state: { splitFrom: path } satisfies SplitEntry });
  };
  const steps: FormSteps = {
    show: async (errors) => {
      if (splitStep && !onlySplitErrors(errors)) {
        await historyBack();
      } else if (!splitStep && onlySplitErrors(errors)) {
        openSplitStep();
      }
    },
    leave: () => (splitStep ? historyBack() : Promise.resolve()),
  };
  const catalogLoad = useEmojiCatalog();
  const { catalog } = catalogLoad;
  const sources = useMemo(
    (): SuggestionSources => ({ history: historyOf(view.operations), groupEmoji: view.groupEmoji, catalog }),
    [view.operations, view.groupEmoji, catalog],
  );
  const rowOf = useMemo(() => emojiRows(sources), [sources]);
  // The day against which the date box says “aujourd’hui” or “hier”, and a capture without a year is read.
  const [today] = useState(() => localDay(new Date()));
  const online = useOnline();
  // The captures a saved expense cites, loaded as « Modifier la dépense » opens.
  const loaded = useKeptCaptures({
    view,
    operation: initial.id,
    versions: editing ? (initial.captures ?? []).map((capture) => capture.version) : [],
    online,
  });
  // Those the form cites, as last rendered: captures added to a saved expense are read with them, first.
  const [cited, setCited] = useState(editing ? initial.captures : undefined);
  const stored = useMemo((): readonly string[] => (cited ?? []).map((capture) => capture.version), [cited]);
  const keptReadings = useMemo(
    () =>
      stored.flatMap((key) => {
        const reading = loaded.kept.get(key)?.reading;
        return reading === undefined ? [] : [{ key, reading }];
      }),
    [stored, loaded.kept],
  );
  // The captures of a receipt, read on the expense's step; on a saved expense, those added to it, on the split's step.
  const ticket = useTicketReading({ today, online, kept: keptReadings });
  const chosen = ticket.state.captures.length > 0 || ticket.state.invalid > 0;
  // A saved expense that keeps captures: those chosen are added to them (decision of the import, point 20); otherwise an import.
  const saved = stored.length > 0;
  const adding = saved && chosen;
  const importing = !saved && chosen;
  const { reading, readingKeys } = ticket.state;
  // Kept on an instance that keeps images only: elsewhere the server would refuse each one, which the bands already said.
  const keptCaptures =
    view.edit.photos && reading !== undefined
      ? async () => {
          if (saved) {
            // Judged over them all, those kept before included: one that brings nothing new leaves the version (point 19).
            const { kept, leaving, overCap } = capturesKept({ stored, reading, captures: readingKeys });
            const brought = await ticket.keep(kept.filter((key) => !stored.includes(key)));
            const leavingVersions = (cited ?? []).flatMap((capture) => (leaving.includes(capture.version) ? [capture.version] : []));
            return { captures: brought.captures, lost: brought.lost + overCap, leaving: leavingVersions };
          }
          const { kept, useful } = capturesToKeep(reading);
          const brought = await ticket.keep(kept.flatMap((index) => readingKeys[index] ?? []));
          return { captures: brought.captures, lost: brought.lost + useful - kept.length };
        }
      : undefined;
  const tags = useTagForm({ view, initial, editing, receipt: importing, emojiOf: (current) => rowOf(current.title, current.emoji).selected });
  const frame = useOperationForm(view, initial, editing ? `/operations/${initial.id}` : '/', formRef, {
    steps,
    savedEmoji: (current) => rowOf(current.title, current.emoji).selected,
    savedTags: tags.saved,
    captures: ticket.state.captures.length > 0,
    keptCaptures,
    // Saved only once every capture is read into one order, the lines then all there; captures all invalid leave nothing to wait for.
    waiting: ticket.state.captures.length > 0 && !readyToSplit(ticket.state),
  });
  const { state, dispatch, errors } = frame;
  if (editing && state.captures !== cited) {
    setCited(state.captures);
  }
  // Each reading goes to the form as it comes, its fields filling as the captures are read; before the paint, so that the band never says read
  // over fields still empty. On a saved expense, the order read on its captures and those added, the lines already there kept (point 20).
  useLayoutEffect(() => {
    if (reading === undefined) {
      return;
    }
    dispatch(saved ? { type: 'addedReading', reading, captures: readingKeys } : { type: 'reading', reading, captures: readingKeys, today });
  }, [reading, readingKeys, dispatch, today, saved]);
  const kept = useKeptCapturesOf(loaded, editing, initial, state, dispatch);
  const gallery = useRef<HTMLInputElement>(null);
  // Captures lost for good, which adding one offers to take out first (point 35).
  const [lostQuestion, setLostQuestion] = useState<readonly string[]>();
  const openAdded = () => {
    if (!frame.sending) {
      gallery.current?.click();
    }
  };
  // Refused while a capture kept may still come; none on a split saved by shares, which shows no captures on its step.
  const addition = kept === undefined || state.mode === 'weights' ? undefined : captureAdding(stored, loaded.kept, loaded.missing);
  const startAdd = () => {
    if (addition?.kind !== 'allowed') {
      return;
    }
    if (addition.lost.length === 0) {
      openAdded();
    } else {
      setLostQuestion(addition.lost);
    }
  };
  // Back to a plain expense, from the sheet of the types or from a reading stopped: asked first when read lines would go.
  const [leaving, setLeaving] = useState(false);
  const plain = () => {
    ticket.clear();
    dispatch({ type: 'plain' });
  };
  // « Remboursement », from the sheet of the types: its page takes the amount typed and nothing else, so that anything else typed is asked first. It
  // takes the place of the form in the history, as the detail of a saved expense does: going back from it does not open an emptied form.
  const carried = typedTotal(state);
  const [reimbursing, setReimbursing] = useState(false);
  const toReimbursement = () => {
    navigate(reimbursementHref({ ...(carried === undefined ? {} : { amount: carried }), back: '/' }), { replace: true });
  };
  const askReimbursement = () => {
    if (frame.sending) {
      return;
    }
    const left = carried === undefined ? state : { ...state, amount: initial.amount };
    if (ticket.state.captures.length > 0 || hasChanged(initial, left)) {
      setReimbursing(true);
    } else {
      toReimbursement();
    }
  };
  // The captures added to a saved expense, after those it keeps, as the bands and the viewer show them.
  const shown = adding && kept !== undefined ? withAdded(kept.captures, ticket.state) : ticket.state;
  const picture = (key: string) => kept?.picture(key) ?? ticket.picture(key);
  // « Annuler l'ajout »: the captures added out, and their lines with them, the order read again on those kept alone.
  const cancelAdd = () => {
    if (frame.sending) {
      return;
    }
    const applied = ticket.state.reading !== undefined;
    ticket.clear();
    if (applied) {
      const alone = keptTicket(stored, loaded.kept);
      dispatch({ type: 'addedReading', reading: alone.reading ?? { kind: 'nothing', captures: [] }, captures: alone.readingKeys });
    }
  };
  // While saving, the captures stay as they were: those to keep are being reduced, and a capture added or taken out then would be lost unsaid.
  const receipt: Receipt = {
    captures: shown,
    picture,
    shown: importing || adding,
    importing,
    ...(adding && kept !== undefined ? { missing: kept.missing } : {}),
    openGallery: () => {
      if (frame.sending) {
        return;
      }
      if (adding) {
        startAdd();
      } else {
        gallery.current?.click();
      }
    },
    leave: () => {
      if (adding) {
        cancelAdd();
        return;
      }
      if (frame.sending) {
        return;
      }
      if (readLines(state) > 0) {
        setLeaving(true);
      } else {
        plain();
      }
    },
    takeAmount: () => {
      dispatch({ type: 'takeReceiptAmount' });
    },
    remove: (key) => {
      if (frame.sending || stored.includes(key)) {
        return;
      }
      if (!adding && ticket.state.captures.length === 1) {
        plain();
      } else {
        ticket.remove(key, readLinesOn(state, key));
      }
    },
    // Those a saved expense keeps wait for the captures added to be saved or let go: they are read with them.
    removable: (key) => !stored.includes(key),
    acknowledge: () => {
      if (ticket.state.captures.length === 0) {
        ticket.clear();
      } else {
        ticket.acknowledge();
      }
    },
  };
  // The gallery of the phone, from « Dépense avec ticket » or « + Ajouter »: a gallery closed without a capture leaves the expense as it was.
  const galleryInput = (
    <input
      ref={gallery}
      className={layout.visuallyHidden}
      type="file"
      accept="image/*"
      multiple
      tabIndex={-1}
      aria-hidden="true"
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = '';
        if (files.length > 0 && !frame.sending) {
          // Added to a saved expense, read on the split's step, where the dishes it brings are given (point 20).
          if (saved && !splitStep) {
            openSplitStep();
          }
          ticket.add(files);
        }
      }}
    />
  );
  // Mounted on the split's step, by a reload or a copied link, the form has lost what was typed: it shows the expense's step, and leaves the split's
  // address for the form's entry before it when there is one, so that the history holds the form once.
  const [reloaded, setReloaded] = useState(splitStep);
  if (reloaded && !splitStep) {
    setReloaded(false);
  }
  useEffect(() => {
    if (reloaded) {
      if (isSplitEntryOf(window.history.state, path)) {
        window.history.back();
      } else {
        navigate(path, { replace: true });
      }
    }
  }, [reloaded, navigate, path]);
  // The split's step reached again by the browser's forward, after « Remettre à parts égales » or on a form mounted anew, opens on its first tab:
  // lines shown in amounts must be saved in amounts.
  if (splitStep && !reloaded && state.mode === 'equal') {
    dispatch({ type: 'tab', mode: 'amounts' });
  }

  const members = useMemo(() => selectionOrder(view.members, view.me, view.operations), [view.members, view.me, view.operations]);
  // Who I am is “Moi” in the narrow places of the form, a member's full name being in the labels.
  const shortName = (id: MemberId) => (id === view.me ? m.form_you() : (view.members.find((member) => member.id === id)?.name ?? id));
  const action = editing ? m.form_save() : m.form_add();
  const captures = ticket.state.captures.length;
  const lines = readLines(state);
  // Not answered while saving: what it takes out would stay in the expense being saved.
  const leavingQuestion = frame.sending ? null : leaving ? (
    <Discard
      question={m.ticket_back_confirm({
        captures: captures === 1 ? m.ticket_back_captures_one() : m.ticket_back_captures({ count: String(captures) }),
        lines: lines === 1 ? m.ticket_back_lines_one() : m.ticket_back_lines({ count: String(lines) }),
      })}
      confirm={m.ticket_back_yes()}
      keepLabel={m.ticket_back_no()}
      onDiscard={() => {
        setLeaving(false);
        plain();
      }}
      onKeep={() => {
        setLeaving(false);
      }}
    />
  ) : lostQuestion === undefined ? null : (
    // In the touch that answers: a browser opens the gallery only then.
    <Discard
      question={
        lostQuestion.length === 1
          ? m.saved_add_lost_one({ rank: String(stored.indexOf(lostQuestion[0] ?? '') + 1) })
          : m.saved_add_lost({ ranks: joinNames(lostQuestion.map((key) => String(stored.indexOf(key) + 1))) })
      }
      confirm={m.saved_add_lost_remove()}
      keepLabel={lostQuestion.length === 1 ? m.saved_add_lost_keep_one() : m.saved_add_lost_keep()}
      onDiscard={() => {
        setLostQuestion(undefined);
        for (const key of lostQuestion) {
          kept?.onRemove?.(key, lostQuestion);
        }
        openAdded();
      }}
      onKeep={() => {
        setLostQuestion(undefined);
        openAdded();
      }}
    />
  );

  // The browser's forward to the split's step takes the sheet away without closing it: it would open again on the way back.
  if (splitStep && reimbursing) {
    setReimbursing(false);
  }

  if (splitStep && !reloaded) {
    return (
      <>
        <FormBar
          frame={frame}
          heading={m.form_split_title()}
          action={action}
          back={{ label: m.form_back_to_expense(), onClick: () => void historyBack() }}
        />
        {leavingQuestion}
        <form id={frame.formId} ref={formRef} className={styles.form} onSubmit={frame.save} noValidate inert={frame.sending}>
          <SplitStep
            view={view}
            members={members}
            state={state}
            errors={errors}
            dispatch={dispatch}
            shortName={shortName}
            today={today}
            onBack={() => void historyBack()}
            {...(importing || adding
              ? {
                  receipt: {
                    captures: shown,
                    picture,
                    ...(addition?.kind === 'refused' ? {} : { onAdd: receipt.openGallery }),
                    onRemove: receipt.remove,
                    removable: receipt.removable,
                    ...(kept === undefined ? {} : { missing: kept.missing, onTakeAmount: receipt.takeAmount }),
                    // A capture added here, read on this step: the band of the expense's step says the reading as it goes.
                    ...(readyToSplit(shown) ? {} : { reading: <ReceiptBand receipt={receipt} state={state} photos={view.edit.photos} /> }),
                  },
                }
              : // Matched with their reading, in amounts: a split saved by shares keeps its tabs (a split by shares after an import is an open
                // question of the decision).
                kept !== undefined && state.receipt !== undefined && state.mode !== 'weights'
                ? {
                    receipt: {
                      captures: kept.captures,
                      picture: kept.picture,
                      missing: kept.missing,
                      ...(kept.onRemove === undefined ? {} : { onRemove: kept.onRemove }),
                      ...(addition?.kind === 'allowed' ? { onAdd: startAdd } : {}),
                    },
                  }
                : {})}
          />
          <QueueErrorLine error={frame.queueError} />
        </form>
        {galleryInput}
      </>
    );
  }

  const customized = isCustomized(state);
  return (
    <>
      <ExpenseStep
        view={view}
        frame={frame}
        formRef={formRef}
        members={members}
        shortName={shortName}
        today={today}
        sources={sources}
        row={rowOf(state.title, state.emoji)}
        tags={tags}
        catalogLoad={catalogLoad}
        heading={editing ? m.form_edit_expense() : importing ? m.form_type_receipt() : m.form_new_expense()}
        chooseType={!editing}
        submit={customized || editing ? action : m.form_add_equal()}
        onSplit={openSplitStep}
        onReimbursement={askReimbursement}
        receipt={receipt}
        {...(kept === undefined || adding
          ? {}
          : { kept: { ...kept, ...(addition === undefined ? {} : { onAdd: addition.kind === 'refused' ? null : startAdd }) } })}
        question={leavingQuestion}
      />
      {reimbursing ? (
        <ReimbursementSheet
          keepsAmount={carried !== undefined}
          sending={frame.sending}
          onConfirm={toReimbursement}
          onClosed={() => {
            setReimbursing(false);
          }}
        />
      ) : null}
      {galleryInput}
    </>
  );
}

/** The captures kept with a saved expense, as « Modifier la dépense » shows, takes out and adds to them. */
interface Kept {
  readonly captures: TicketCaptures;
  readonly picture: (key: string) => string | undefined;
  readonly missing: (key: string) => MissingCapture | undefined;
  /**
   * Takes a capture out, with the others of `together` taken out at the same time, the order read on those left. None while a capture may still
   * bring its reading, its lines needed to know what leaves (`captureRemovable`).
   */
  readonly onRemove?: (key: string, together?: readonly string[]) => void;
  /** Opens the gallery for one more capture; `null` while refused; none, no capture can be added (`KeptBand`). */
  readonly onAdd?: (() => void) | null;
}

/**
 * The captures an expense saved with them cites, `loaded`, the form matched with their reading as they come (`reopen`), again from its lines when a
 * reading comes later; none on a new expense, on an instance that keeps no captures, or once the last is taken out.
 */
function useKeptCapturesOf(
  loaded: KeptCaptures,
  editing: boolean,
  initial: FormState,
  state: FormState,
  dispatch: (action: SavedReceiptAction) => void,
): Kept | undefined {
  const versions = editing ? (initial.captures ?? []) : [];
  const cited = state.captures;
  const captures = useMemo(() => keptTicket(cited?.map((capture) => capture.version) ?? [], loaded.kept), [cited, loaded.kept]);
  // Matched again only when a reading comes: a capture taken out reads the order again itself.
  const matchedWith = useRef<ReadonlyMap<string, KeptCapture>>(undefined);
  useLayoutEffect(() => {
    if (matchedWith.current === loaded.kept) {
      return;
    }
    matchedWith.current = loaded.kept;
    if (captures.reading !== undefined) {
      dispatch({ type: 'reopen', reading: captures.reading, captures: captures.readingKeys });
    }
  }, [loaded.kept, captures, dispatch]);
  if (loaded.disabled || cited === undefined || versions.length === 0) {
    return undefined;
  }
  if (
    !captureRemovable(
      cited.map((capture) => capture.version),
      loaded.kept,
      loaded.missing,
    )
  ) {
    return { captures, picture: loaded.picture, missing: loaded.missing };
  }
  return {
    captures,
    picture: loaded.picture,
    missing: loaded.missing,
    onRemove: (key, together = [key]) => {
      const left = keptTicket(
        cited.flatMap((capture) => (capture.version === key || together.includes(capture.version) ? [] : [capture.version])),
        loaded.kept,
      );
      dispatch({ type: 'removeCapture', capture: key, reading: left.reading, captures: left.readingKeys });
    },
  };
}

/** What both steps do with the captures of a receipt: those of an import, or those added to a saved expense after the ones it keeps. */
interface Receipt {
  readonly captures: TicketCaptures;
  readonly picture: (key: string) => string | undefined;
  /** Whether the bands of the import show: captures chosen, or the message of those nothing was recognized on. */
  readonly shown: boolean;
  /** Whether the expense is one with a receipt being imported, not a saved one captures are added to: its lines are given on the split's step. */
  readonly importing: boolean;
  readonly openGallery: () => void;
  /**
   * Back to a plain expense, captures and read lines out, what was typed kept: asked first when read lines would go. On a saved expense, the
   * captures added out (« Annuler l'ajout »).
   */
  readonly leave: () => void;
  /** « Prendre Y »: the amount read in place of the one typed. */
  readonly takeAmount: () => void;
  readonly remove: (key: string) => void;
  /** Whether `remove` takes this capture out: not one a saved expense keeps while captures are added to it. */
  readonly removable: (key: string) => boolean;
  /** Captures added to a saved expense: why one it keeps is not shown whole. */
  readonly missing?: (key: string) => MissingCapture | undefined;
  readonly acknowledge: () => void;
}

/** The band of the expense's step, with what its buttons do to the captures; a capture touched opens the viewer, on the expense's step only. */
function ReceiptBand({
  receipt,
  state,
  photos,
  onView,
}: {
  readonly receipt: Receipt;
  readonly state: FormState;
  readonly photos: boolean;
  readonly onView?: (capture: number) => void;
}) {
  return (
    <ExpenseBand
      captures={receipt.captures}
      picture={receipt.picture}
      photos={photos}
      state={state}
      onAdd={receipt.openGallery}
      onRemove={receipt.remove}
      onAcknowledge={receipt.acknowledge}
      onWithout={receipt.leave}
      onTakeAmount={receipt.takeAmount}
      {...(onView === undefined ? {} : { onView })}
    />
  );
}

interface ExpenseStepProps {
  readonly view: GroupView;
  readonly frame: ReturnType<typeof useOperationForm>;
  readonly formRef: RefObject<HTMLFormElement | null>;
  readonly members: readonly Member[];
  readonly shortName: (id: MemberId) => string;
  readonly today: string;
  /** What the emoji suggested for the title are drawn from. */
  readonly sources: SuggestionSources;
  /** The row under the title, for the title and the emoji chosen. */
  readonly row: EmojiRow;
  readonly tags: TagForm;
  readonly catalogLoad: EmojiCatalogLoad;
  readonly heading: string;
  /** Whether the title opens the sheet of the types, on a new expense only. */
  readonly chooseType: boolean;
  /** The label of the button that saves the expense. */
  readonly submit: string;
  /** Opens the split's step. */
  readonly onSplit: () => void;
  /** Leaves for the page of a reimbursement. */
  readonly onReimbursement: () => void;
  readonly receipt: Receipt;
  /** The captures kept with a saved expense, in « Modifier la dépense ». */
  readonly kept?: Kept;
  /** A question under the bar, as the split's step asks it: down the page, the actions held at the bottom would cover its answers. */
  readonly question: ReactNode;
}

/**
 * The expense's step: what, how much, its emoji, who paid, when and who shares it; a customized split shows in a card, and the buttons stay at the
 * bottom.
 */
function ExpenseStep({
  view,
  frame,
  formRef,
  members,
  shortName,
  today,
  sources,
  row,
  tags,
  catalogLoad,
  heading,
  chooseType,
  submit,
  onSplit,
  onReimbursement,
  receipt,
  kept,
  question,
}: ExpenseStepProps) {
  const { state, dispatch, errors } = frame;
  const ids = { title: useId(), amount: useId(), date: useId(), payer: useId(), split: useId() };
  const dateError = errors.date === undefined ? undefined : m.form_error_date_invalid();
  const customized = isCustomized(state);
  const payerSheet = useRef<HTMLDialogElement>(null);
  const payerOpener = useRef<HTMLButtonElement>(null);
  // Several payers are chosen in the sheet's second mode, which it opens on while there are co-payers.
  const [multiple, setMultiple] = useState(false);
  const payers = payersOf(state);
  const payerMessage = payerError(errors, state, view);
  const [types, setTypes] = useState(false);
  const { importing, shown } = receipt;
  const [viewing, setViewing] = useState<number>();
  // Back to a plain expense, the viewer has nothing left to show: a new import opens without it.
  if (!shown && kept === undefined && viewing !== undefined) {
    setViewing(undefined);
  }
  const paid = shown || kept !== undefined ? paidLine(state) : undefined;
  return (
    <>
      <FormBar
        frame={frame}
        heading={heading}
        {...(chooseType
          ? {
              onHeading: {
                label: m.form_type_open({ title: heading }),
                onClick: () => {
                  setTypes(true);
                },
              },
            }
          : {})}
      />
      {question}
      <form
        id={frame.formId}
        ref={formRef}
        className={`${styles.form ?? ''} ${styles.withActions ?? ''}`}
        onSubmit={frame.save}
        noValidate
        inert={frame.sending}
      >
        {shown ? <ReceiptBand receipt={receipt} state={state} photos={view.edit.photos} onView={setViewing} /> : null}
        {kept === undefined ? null : (
          <KeptBand
            captures={kept.captures}
            picture={kept.picture}
            missing={kept.missing}
            removable={kept.onRemove !== undefined}
            onView={setViewing}
            {...(kept.onAdd === undefined ? {} : { onAdd: kept.onAdd })}
          />
        )}
        <div className={styles.top}>
          <Box id={ids.title} label={m.form_title()} error={titleError(errors)}>
            <input
              id={ids.title}
              className={styles.input}
              type="text"
              autoComplete="off"
              maxLength={100}
              value={state.title}
              {...labelled(ids.title, titleError(errors))}
              onChange={(event) => {
                dispatch({ type: 'title', value: event.target.value });
              }}
            />
          </Box>
          <Box id={ids.amount} label={m.form_amount()} error={amountError(errors)} money>
            <span className={styles.moneyLine}>
              <input
                id={ids.amount}
                className={`${styles.input ?? ''} ${styles.money ?? ''}`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                // Every amount typed without a total: they make it, shown as it will be saved.
                placeholder={customized && state.mode === 'amounts' ? centsToInput(typedSum(state)) : '0,00'}
                value={state.amount}
                {...labelled(ids.amount, amountError(errors))}
                onChange={(event) => {
                  dispatch({ type: 'amount', value: event.target.value });
                }}
              />
              <span aria-hidden="true">€</span>
            </span>
          </Box>
          {paid === undefined ? null : (
            <p className={styles.paidLine}>{m.form_paid_line({ paid: formatCents(paid.paid), discounts: formatCents(paid.discounts) })}</p>
          )}
        </div>
        <EmojiChoice
          view={view}
          title={state.title}
          row={row}
          sources={sources}
          loadFailed={catalogLoad.failed}
          onRetry={catalogLoad.retry}
          onChoose={(emoji) => {
            dispatch({ type: 'emoji', emoji });
          }}
        />
        <div className={styles.cases}>
          <Case id={ids.payer} label={m.form_payer()} value={payers.length === 0 ? m.form_choose() : payerNames(view, payers)} error={payerMessage}>
            <button
              ref={payerOpener}
              className={styles.overlay}
              type="button"
              aria-haspopup="dialog"
              aria-labelledby={`${ids.payer}-label ${ids.payer}-value`}
              {...invalid(ids.payer, payerMessage)}
              onClick={() => {
                setMultiple(state.coPayers.length > 0);
                payerSheet.current?.showModal();
              }}
            />
          </Case>
          <Case id={ids.date} label={m.form_date()} value={state.date === '' ? m.form_choose() : shortDay(state.date, today)} error={dateError}>
            <DateInput id={ids.date} value={state.date} error={dateError} dispatch={dispatch} />
          </Case>
        </div>
        <ExpenseTags form={tags} state={state} dispatch={dispatch} />
        <Split view={view} members={members} state={state} errors={errors} shortName={shortName} dispatch={dispatch} splitId={ids.split} />
        {/* The lines read are the split itself, said on its step: the card would count them as amounts set apart before any is given. */}
        {importing ? null : <SplitCard members={members} state={state} dispatch={dispatch} shortName={shortName} />}
        <QueueErrorLine error={frame.queueError} />
        {importing ? (
          <div className={styles.actions}>
            {/* The lines read are attributed on the split's step, open once every capture is read into one order. */}
            <button className={styles.secondary} type="button" disabled={frame.sending || !readyToSplit(receipt.captures)} onClick={onSplit}>
              {m.ticket_to_split()}
            </button>
          </div>
        ) : (
          <div className={styles.actions}>
            <button className={styles.primary} type="submit" aria-disabled={!frame.valid} disabled={frame.sending}>
              {frame.sending ? m.form_saving() : submit}
            </button>
            {/* Grey under two members, without moving: a split of one member has nothing to precise. */}
            <button
              className={styles.secondary}
              type="button"
              disabled={frame.sending || (!customized && state.checked.length < 2)}
              onClick={onSplit}
            >
              {customized ? m.form_modify_split() : m.form_precise()}
            </button>
          </div>
        )}
      </form>
      {/* Outside the form: its buttons are not the form's own, and those who look for the avatars of « Pour qui » in the form find them alone. */}
      <PayerSheet
        dialog={payerSheet}
        opener={payerOpener}
        view={view}
        members={members}
        state={state}
        errors={errors}
        shortName={shortName}
        dispatch={dispatch}
        multiple={multiple}
        onMultiple={() => {
          setMultiple(true);
        }}
      />
      {types ? (
        <TypeSheet
          type={importing ? 'receipt' : 'expense'}
          onChoose={(type: ChosenType) => {
            if (type === 'receipt') {
              // In the gesture that touched the type: a browser opens the gallery only then.
              receipt.openGallery();
            } else if (type === 'reimbursement') {
              onReimbursement();
            } else {
              receipt.leave();
            }
          }}
          onClosed={() => {
            setTypes(false);
          }}
        />
      ) : null}
      {viewing === undefined ? null : (
        <CaptureViewing
          view={view}
          members={members.filter((member) => state.checked.includes(member.id))}
          shortName={shortName}
          state={state}
          dispatch={dispatch}
          receipt={
            kept ?? {
              captures: receipt.captures,
              picture: receipt.picture,
              onRemove: receipt.remove,
              removable: receipt.removable,
              ...(receipt.missing === undefined ? {} : { missing: receipt.missing }),
            }
          }
          today={today}
          start={viewing}
          readOnly={false}
          onClosed={() => {
            setViewing(undefined);
          }}
        />
      )}
    </>
  );
}

interface SplitProps {
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
  readonly splitId: string;
}

/** Who shares an expense: a grid of avatars to check, each equal share beside. */
function Split({ view, members, state, errors, shortName, dispatch, splitId }: SplitProps) {
  const error = splitError(errors, state);
  const errorId = `${splitId}-error`;
  return (
    <fieldset className={styles.split} {...(error === undefined ? {} : { 'aria-describedby': errorId, tabIndex: -1 })}>
      <legend className={layout.visuallyHidden}>{m.form_for_whom()}</legend>
      <div className={styles.splitHead}>
        <span className={styles.forWhom}>{m.form_for_whom_count({ checked: String(state.checked.length), members: String(members.length) })}</span>
        <button
          className={styles.quick}
          type="button"
          onClick={() => {
            dispatch({ type: 'checkAll', members: members.map((member) => member.id) });
          }}
        >
          {m.form_check_all()}
        </button>
        <button
          className={styles.quick}
          type="button"
          onClick={() => {
            dispatch({ type: 'uncheckAll' });
          }}
        >
          {m.form_uncheck_all()}
        </button>
        <Status state={state} />
      </div>
      <MemberGrid
        view={view}
        members={members}
        checked={state.checked}
        shortName={shortName}
        onToggle={(member) => {
          dispatch({ type: 'toggle', member });
        }}
      />
      {error === undefined ? null : (
        <p id={errorId} className={layout.error}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Next to “For whom”: each equal share; a customized split says its shares in its card. */
function Status({ state }: { readonly state: FormState }) {
  const each = eachShare(state);
  const text =
    each === undefined
      ? ''
      : each.low === each.high
        ? m.form_each({ amount: formatCents(each.low) })
        : m.form_each_range({ low: centsToInput(each.low), high: formatCents(each.high) });
  return (
    <span className={styles.status} aria-live="polite">
      {text}
    </span>
  );
}

interface PayerSheetProps {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly opener: RefObject<HTMLButtonElement | null>;
  readonly view: GroupView;
  readonly members: readonly Member[];
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
  /** Whether several payers are chosen: avatars toggle, and each payer has a line of amount. */
  readonly multiple: boolean;
  readonly onMultiple: () => void;
}

/**
 * Who paid, a sheet from the bottom over the form, a native modal dialog: a touch on an avatar picks them and closes it; « OK », Escape or a touch
 * on the backdrop leave the payer as it was. « Plusieurs payeurs » turns it to several: each touch adds or takes away a payer, the first paying what
 * the amounts typed for the others leave of the total.
 */
function PayerSheet({ dialog, opener, view, members, state, errors, shortName, dispatch, multiple, onMultiple }: PayerSheetProps) {
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const done = useRef<HTMLButtonElement>(null);
  const payers = payersOf(state);
  const close = () => {
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      className={sheet.sheet}
      aria-labelledby={titleId}
      onClose={() => {
        // Browsers give the focus back to the case by themselves; a test environment may not.
        opener.current?.focus();
      }}
      {...backdrop}
    >
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={titleId} className={sheet.sheetTitle}>
            {m.form_payer()}
          </h2>
          <button ref={done} className={styles.sheetDone} type="button" onClick={close}>
            {m.form_payer_done()}
          </button>
        </div>
        <MemberGrid
          view={view}
          members={members}
          checked={payers}
          shortName={shortName}
          onToggle={(member) => {
            if (multiple) {
              dispatch({ type: 'togglePayer', member });
            } else {
              dispatch({ type: 'payer', member });
              close();
            }
          }}
        />
        {multiple ? (
          <PayerLines view={view} state={state} errors={errors} shortName={shortName} dispatch={dispatch} />
        ) : (
          <button
            className={styles.morePayers}
            type="button"
            onClick={() => {
              onMultiple();
              // The link goes away: the focus stays in the sheet.
              done.current?.focus();
            }}
          >
            {m.form_several_payers()}
          </button>
        )}
      </div>
    </dialog>
  );
}

/** Who paid what: the first payer pays the rest of the total, shown grey and never typed; each other payer types their amount. */
function PayerLines({
  view,
  state,
  errors,
  shortName,
  dispatch,
}: {
  readonly view: GroupView;
  readonly state: FormState;
  readonly errors: FormErrors;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
}) {
  const ids = { rest: useId() };
  const total = payersTotal(state);
  const rest = payerRest(state);
  // The others pay the whole total or more: the first would pay nothing, which an entry refuses; said at once, as an amount above the total is.
  // Discounts that take the whole amount are told on the split's step: what the co-payers pay of a paid amount at 0 or below says nothing.
  const over = state.coPayers.length > 0 && rest !== undefined && rest <= 0 && reachedByDiscounts(state) === undefined;
  const restMessage = over ? othersMessage(rest, state) : undefined;
  return (
    <>
      <div className={styles.payersHead}>
        <h3 className={styles.payersTitle}>{m.form_who_paid_what()}</h3>
        {total === undefined ? null : <span>{m.form_payers_total({ amount: formatCents(total) })}</span>}
      </div>
      <ul className={`${split.lines ?? ''} ${styles.payerLines ?? ''}`}>
        {state.payer === undefined ? null : (
          <li className={split.line}>
            <Avatar member={memberOf(view, state.payer)} view={view} />
            <span className={split.name}>{shortName(state.payer)}</span>
            <output
              className={`${split.amount ?? ''} ${styles.rest ?? ''}`}
              aria-label={m.form_payer_rest({ name: view.nameOf(state.payer) })}
              data-over={over}
              {...(restMessage === undefined ? {} : { 'aria-describedby': `${ids.rest}-error` })}
            >
              {rest === undefined ? '' : centsToInput(Math.max(0, rest))}
            </output>
            {restMessage === undefined ? null : (
              <p id={`${ids.rest}-error`} className={`${layout.error ?? ''} ${split.lineError ?? ''}`}>
                {restMessage}
              </p>
            )}
          </li>
        )}
        {state.coPayers.map((coPayer) => (
          <CoPayerLine
            key={coPayer.member}
            view={view}
            member={coPayer.member}
            amount={coPayer.amount}
            error={errors.coPayers?.[coPayer.member]}
            shortName={shortName}
            dispatch={dispatch}
          />
        ))}
      </ul>
    </>
  );
}

function CoPayerLine({
  view,
  member,
  amount,
  error,
  shortName,
  dispatch,
}: {
  readonly view: GroupView;
  readonly member: MemberId;
  readonly amount: string;
  readonly error: CoPayerError | undefined;
  readonly shortName: (id: MemberId) => string;
  readonly dispatch: (action: FormAction) => void;
}) {
  const inputId = useId();
  const name = view.nameOf(member);
  const message = error === undefined ? undefined : coPayerLineMessages[error]();
  return (
    <li className={split.line}>
      <Avatar member={memberOf(view, member)} view={view} />
      <span className={split.name}>{shortName(member)}</span>
      <button
        className={layout.iconButton}
        type="button"
        aria-label={m.form_payer_remove({ name })}
        onClick={() => {
          dispatch({ type: 'togglePayer', member });
        }}
      >
        <CloseIcon />
      </button>
      <input
        id={inputId}
        className={split.amount}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        aria-label={m.form_paid_by_amount({ name })}
        value={amount}
        data-fixed={amount.trim() !== ''}
        {...invalid(inputId, message)}
        onChange={(event) => {
          dispatch({ type: 'coPayerAmount', member, value: event.target.value });
        }}
      />
      {message === undefined ? null : (
        <p id={`${inputId}-error`} className={`${layout.error ?? ''} ${split.lineError ?? ''}`}>
          {message}
        </p>
      )}
    </li>
  );
}

/**
 * What the others' amounts do to the first payer's: they make the total, or go over it by `-rest`; beside discounts, what was paid, which a discount
 * typed on the split's step may have brought under the co-payers' amounts.
 */
function othersMessage(rest: number, state: FormState): string {
  const paid = discountsSum(state) > 0 ? payersTotal(state) : undefined;
  if (paid !== undefined && paid > 0) {
    return rest < 0
      ? m.form_error_copayers_over_paid({ amount: formatCents(-rest), paid: formatCents(paid) })
      : m.form_error_copayers_paid({ paid: formatCents(paid) });
  }
  return rest < 0 ? m.form_error_copayers_over({ amount: formatCents(-rest) }) : m.form_error_copayers_total();
}

const coPayerCaseMessages: Record<CoPayerError, (inputs: { name: string }) => string> = {
  missing: m.form_error_copayer_missing,
  invalid: m.form_error_copayer_invalid,
  zero: m.form_error_copayer_zero,
};

const coPayerLineMessages: Record<CoPayerError, () => string> = {
  missing: m.form_error_member_missing,
  invalid: m.form_error_member_amount,
  zero: m.form_error_copayer_line_zero,
};

/** What the case « Payé par » says of its errors: nobody chosen, the amount of a co-payer, or co-payers who pay the whole total. */
function payerError(errors: FormErrors, state: FormState, view: GroupView): string | undefined {
  if (errors.payer === 'required') {
    return m.form_error_payer_required();
  }
  for (const { member } of state.coPayers) {
    const code = errors.coPayers?.[member];
    if (code !== undefined) {
      return coPayerCaseMessages[code]({ name: view.nameOf(member) });
    }
  }
  const rest = payerRest(state);
  return errors.payer === 'nothing_left' && rest !== undefined ? othersMessage(rest, state) : undefined;
}

// Records keyed by every error code: a new code cannot go without its message.
const titleMessages: Record<NonNullable<FormErrors['title']>, () => string> = {
  required: m.form_error_title_required,
  too_long: m.form_error_title_too_long,
};

function titleError(errors: FormErrors): string | undefined {
  return errors.title === undefined ? undefined : titleMessages[errors.title]();
}
