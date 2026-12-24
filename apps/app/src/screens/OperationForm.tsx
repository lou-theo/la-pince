import type { Member, MemberId, RevisionTags, SuggestionSources } from '@la-pince/core';
import { type ChangeEvent, type ReactNode, type RefObject, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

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
import { localDay } from '../model/dates.ts';
import { type EmojiRow, emojiRows, historyOf } from '../model/emojiPicker.ts';
import { addedEqually, carriedFields, losesByCarrying } from '../model/incomeForm.ts';
import { keptSections, type ProbableMembers, probableMembers, selectionOrder } from '../model/members.ts';
import { centsToInput, formatCents } from '../model/money.ts';
import { eachShare, type FormState, hasChanged, typedTotal } from '../model/operationForm.ts';
import { restQuestion } from '../model/restQuestion.ts';
import { splitGap } from '../model/split.ts';
import { readyToSplit, type TicketCaptures } from '../model/ticketCaptures.ts';
import { capturesToKeep, paidLine, readLines, readLinesOn } from '../model/ticketImport.ts';
import { CaptureViewing } from './CaptureViewer.tsx';
import { ChangeTypeSheet, reimbursementQuestion, type TypeQuestion } from './ChangeTypeSheet.tsx';
import { DiscardSheet } from './DiscardSheet.tsx';
import { EmojiChoice } from './EmojiPicker.tsx';
import { DayCase, FormBar, QueueErrorLine, useOperationForm } from './FormFrame.tsx';
import { FormTop } from './FormTop.tsx';
import layout from './Layout.module.css';
import styles from './OperationForm.module.css';
import { PayerCase, PayerSheet } from './PayerSheet.tsx';
import { RestQuestionSheet } from './RestQuestionSheet.tsx';
import { SplitField } from './SplitField.tsx';
import { SplitStep, WaitingCard } from './SplitStep.tsx';
import { StepActions } from './StepActions.tsx';
import { ExpenseTags, type TagForm, useTagForm } from './TagRow.tsx';
import { ExpenseBand, KeptBand, ReceiptCard } from './TicketBand.tsx';
import { FROM_TAB, type OperationType } from './TypeTabs.tsx';
import { type EmojiCatalogLoad, useEmojiCatalog } from './useEmojiCatalog.ts';
import { type KeptCaptures, type MissingCapture, useKeptCaptures } from './useKeptCaptures.ts';
import { useOnline } from './useOnline.ts';
import { useSplitStep } from './useSplitStep.ts';
import { useTicketReading } from './useTicketReading.ts';
import { type GroupView, joinNames, refundedText } from './view.ts';

interface OperationFormProps {
  readonly view: GroupView;
  readonly initial: FormState;
  /** The form before anything was typed, when `initial` holds what was typed in the form of an income. */
  readonly opened?: FormState;
  /** What was already given back on a saved expense, said as keeping its split. */
  readonly refunded?: number;
  /** Whether the expense is already saved: the title, the button and the way back change. */
  readonly editing: boolean;
  /** Where closing a new expense leads: the screen its first form opened from, which a change of type passes on (`carriedBack`). */
  readonly back?: string;
}

/**
 * Form of an expense, new or to modify, on the whole screen, in two steps: the expense and who shares it, which adds it in equal shares whatever the
 * other step holds; then, if asked, the split in amounts or in shares, saved from there. Saved, it opens the expense's detail.
 */
export function OperationForm({ view, initial, opened = initial, refunded = 0, editing, back = '/' }: OperationFormProps): ReactNode {
  const formRef = useRef<HTMLFormElement>(null);
  const [, navigate] = useLocation();
  const split = useSplitStep();
  const catalogLoad = useEmojiCatalog();
  const { catalog } = catalogLoad;
  const sources = useMemo(
    (): SuggestionSources => ({ history: historyOf(view.operations), groupEmoji: view.groupEmoji, catalog }),
    [view.operations, view.groupEmoji, catalog],
  );
  const suggestedRow = useMemo(() => emojiRows(sources), [sources]);
  // As opened: the group read again meanwhile may say the expense otherwise.
  const [first] = useState(initial);
  const rowOf = (title: string, emoji: FormState['emoji']): EmojiRow => {
    const row = suggestedRow(title, emoji);
    // Completing an expense gives it no emoji it did not have: the one suggested is for a title being typed.
    return first.toComplete === true && emoji === undefined && title.trim() === first.title.trim() ? { ...row, selected: undefined } : row;
  };
  // The day against which the date box says “aujourd’hui” or “hier”, and a capture without a year is read.
  const [today] = useState(() => localDay(new Date()));
  // The sections of « Pour qui » as they stood at its first touch, null for a single grid: a day or a tag changed afterwards, or a member
  // joining the group, moves nobody under the finger, on the expense's step and back from the split's.
  const [frozen, setFrozen] = useState<readonly MemberId[] | null>();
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
  const frame = useOperationForm(view, initial, editing ? `/operations/${initial.id}` : back, formRef, {
    opened,
    // The lines read on a receipt are the split itself: its first step only leads to them.
    saves: editing || importing || split.shown ? undefined : addedEqually,
    steps: split.steps,
    asks: {
      question: (current) => restQuestion(current, { opened: first, saved: editing, onSplit: split.shown }),
      step: split.shown ? 'split' : 'expense',
    },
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
  // Back to a plain expense, from the band of the captures: asked first when read lines would go.
  const [leaving, setLeaving] = useState(false);
  const plain = () => {
    ticket.clear();
    dispatch({ type: 'plain' });
  };
  // « Remboursement », from the tabs of the types: its page takes the amount typed and nothing else, so that anything else typed is asked first. It
  // takes the place of the form in the history, as the detail of a saved expense does: going back from it does not open an emptied form. Each type
  // closes back to the screen the first one opened from.
  const carried = typedTotal(state);
  const [asked, setAsked] = useState<'reimbursement' | 'income'>();
  const captured = ticket.state.captures.length > 0;
  const toReimbursement = () => {
    navigate(reimbursementHref({ ...(carried === undefined ? {} : { amount: carried }), back }), { replace: true, state: FROM_TAB });
  };
  const askReimbursement = () => {
    if (frame.sending) {
      return;
    }
    const left = carried === undefined ? state : { ...state, amount: opened.amount };
    if (captured || hasChanged(opened, left)) {
      setAsked('reimbursement');
    } else {
      toReimbursement();
    }
  };
  // « Revenu »: its form takes every field both have, so that only what it has not is asked first.
  const toIncome = () => {
    navigate('/nouveau-revenu', { replace: true, state: { carried: carriedFields(state), retour: back, ...FROM_TAB } });
  };
  const askIncome = () => {
    if (frame.sending) {
      return;
    }
    if (captured || losesByCarrying(state, opened)) {
      setAsked('income');
    } else {
      toIncome();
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
  // The gallery of the phone, from « Remplir depuis un ticket » or « + Ajouter »: a gallery closed without a capture leaves the expense as it was.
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
          if (saved && !split.open) {
            split.start();
          }
          ticket.add(files);
        }
      }}
    />
  );
  // The split's step reached again by the browser's forward, after « Remettre à parts égales » or on a form mounted anew, opens on its first tab:
  // lines shown in amounts must be saved in amounts.
  if (split.shown && state.mode === 'equal') {
    dispatch({ type: 'tab', mode: 'amounts' });
  }

  const members = useMemo(() => selectionOrder(view.members, view.me, view.operations), [view.members, view.me, view.operations]);
  // Read again when the day, the tags or the group change, until the first touch, not at each key typed elsewhere: it goes through all the
  // group's operations. A day half typed counts as today, and an expense being modified is left out of its own history.
  const day = /^\d{4}-\d{2}-\d{2}$/.test(state.date) ? state.date : today;
  const probeTags: RevisionTags | undefined = frozen === undefined ? tags.saved(state) : undefined;
  const probeKey = JSON.stringify(probeTags);
  const probable = useMemo(
    () =>
      probeTags === undefined
        ? undefined
        : probableMembers(view.members, view.me, editing ? view.operations.filter((operation) => operation.id !== initial.id) : view.operations, {
            day,
            tags: probeTags,
          }),
    // eslint-disable-next-line react-hooks/exhaustive-deps, react-x/exhaustive-deps -- `probeTags` is a new object at each render: `probeKey` stands for its content.
    [view.members, view.me, view.operations, editing, initial.id, day, probeKey],
  );
  const sections = frozen === undefined ? probable : frozen === null ? undefined : keptSections(members, frozen);
  const freeze = () => {
    if (frozen === undefined) {
      setFrozen(probable === undefined ? null : probable.probable.map((member) => member.id));
    }
  };
  // Who I am is “Moi” in the narrow places of the form, a member's full name being in the labels.
  const shortName = (id: MemberId) => (id === view.me ? m.form_you() : (view.members.find((member) => member.id === id)?.name ?? id));
  const action = editing ? m.form_save() : m.form_add();
  const captures = ticket.state.captures.length;
  const lines = readLines(state);
  // Not answered while saving: what it takes out would stay in the expense being saved.
  const leavingQuestion = frame.sending ? null : leaving ? (
    <DiscardSheet
      title={m.ticket_back_confirm({
        captures: captures === 1 ? m.ticket_back_captures_one() : m.ticket_back_captures({ count: String(captures) }),
        lines: lines === 1 ? m.ticket_back_lines_one() : m.ticket_back_lines({ count: String(lines) }),
      })}
      text={m.ticket_back_text()}
      submit={m.ticket_back_yes()}
      keep={m.ticket_back_no()}
      onDiscard={() => {
        setLeaving(false);
        plain();
      }}
      onKeep={() => {
        setLeaving(false);
      }}
    />
  ) : lostQuestion === undefined ? null : (
    <DiscardSheet
      title={
        lostQuestion.length === 1
          ? m.saved_add_lost_one({ rank: String(stored.indexOf(lostQuestion[0] ?? '') + 1) })
          : m.saved_add_lost({ ranks: joinNames(lostQuestion.map((key) => String(stored.indexOf(key) + 1))) })
      }
      text={lostQuestion.length === 1 ? m.saved_add_lost_text_one() : m.saved_add_lost_text()}
      submit={m.saved_add_lost_remove()}
      tone="danger"
      other={{
        label: lostQuestion.length === 1 ? m.saved_add_lost_keep_one() : m.saved_add_lost_keep(),
        onClick: () => {
          setLostQuestion(undefined);
          openAdded();
        },
      }}
      keep={m.remove_cancel()}
      onDiscard={() => {
        setLostQuestion(undefined);
        for (const key of lostQuestion) {
          kept?.onRemove?.(key, lostQuestion);
        }
        openAdded();
      }}
      onKeep={() => {
        setLostQuestion(undefined);
      }}
    />
  );

  // The browser's forward to the split's step takes the sheet away without closing it: it would open again on the way back.
  if (split.open && asked !== undefined) {
    setAsked(undefined);
  }

  const restAsked =
    frame.asked === undefined ? null : (
      <RestQuestionSheet
        view={view}
        question={frame.asked}
        editing={editing}
        count={state.checked.length}
        onAnswer={frame.answer}
        onContinue={() => {
          if (!split.shown) {
            split.start();
          }
        }}
        onClosed={frame.unask}
      />
    );

  if (split.shown) {
    return (
      <>
        <FormBar
          frame={frame}
          heading={m.form_split_title()}
          action={action}
          back={{ label: m.form_back_to_expense(), onClick: split.direct ? frame.close : split.back }}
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
            onBack={split.back}
            {...(first.toComplete === true ? { opened: first } : {})}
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
        {restAsked}
        {galleryInput}
      </>
    );
  }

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
        heading={editing ? m.form_edit_expense() : m.form_new_expense()}
        editing={editing}
        onSplit={split.start}
        onType={(type) => {
          if (type === 'reimbursement') {
            askReimbursement();
          } else if (type === 'income') {
            askIncome();
          }
        }}
        refunded={refunded}
        receipt={receipt}
        {...(sections === undefined ? {} : { sections })}
        onTouch={freeze}
        {...(kept === undefined || adding
          ? {}
          : { kept: { ...kept, ...(addition === undefined ? {} : { onAdd: addition.kind === 'refused' ? null : startAdd }) } })}
        question={leavingQuestion}
      />
      {asked === undefined ? null : (
        <ChangeTypeSheet
          question={asked === 'income' ? incomeQuestion() : reimbursementQuestion('expense', carried !== undefined)}
          sending={frame.sending}
          onConfirm={asked === 'income' ? toIncome : toReimbursement}
          onClosed={() => {
            setAsked(undefined);
          }}
        />
      )}
      {restAsked}
      {galleryInput}
    </>
  );
}

const incomeQuestion = (): TypeQuestion => ({
  title: m.form_to_income_title(),
  text: m.form_to_income_text(),
  submit: m.form_to_income_submit(),
  cancel: m.form_to_reimbursement_cancel(),
});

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
  /** Whether the expense is already saved: no tabs of the types nor card of a receipt then, and its split is saved as it stands. */
  readonly editing: boolean;
  /** Opens the split's step. */
  readonly onSplit: () => void;
  /** Leaves for the form of another type, from its tab. */
  readonly onType: (type: OperationType) => void;
  readonly refunded: number;
  readonly receipt: Receipt;
  /** The captures kept with a saved expense, in « Modifier la dépense ». */
  readonly kept?: Kept;
  /** The sections of « Pour qui » (`SplitField`). */
  readonly sections?: ProbableMembers;
  readonly onTouch: () => void;
  /** A question under the bar, as the split's step asks it: down the page, the actions held at the bottom would cover its answers. */
  readonly question: ReactNode;
}

/** The expense's step: what, how much, its emoji, who paid, when and who shares it, its buttons staying at the bottom. */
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
  editing,
  onSplit,
  onType,
  refunded,
  receipt,
  kept,
  sections,
  onTouch,
  question,
}: ExpenseStepProps) {
  const { state, saved, judged, dispatch, errors } = frame;
  const ids = { title: useId(), amount: useId(), date: useId(), payer: useId(), split: useId() };
  const payerSheet = useRef<HTMLDialogElement>(null);
  const payerOpener = useRef<HTMLButtonElement>(null);
  // Several payers are chosen in the sheet's second mode, which it opens on while there are co-payers.
  const [multiple, setMultiple] = useState(false);
  const { importing, shown } = receipt;
  const [viewing, setViewing] = useState<number>();
  // Back to a plain expense, the viewer has nothing left to show: a new import opens without it.
  if (!shown && kept === undefined && viewing !== undefined) {
    setViewing(undefined);
  }
  const paid = shown || kept !== undefined ? paidLine(state) : undefined;
  const gap = editing ? splitGap(state) : undefined;
  return (
    <>
      <FormBar frame={frame} heading={heading} {...(editing ? {} : { type: { current: 'expense', onChoose: onType } })} />
      {question}
      <form
        id={frame.formId}
        ref={formRef}
        className={`${styles.form ?? ''} ${styles.withActions ?? ''}`}
        data-gap={gap !== undefined}
        onSubmit={frame.save}
        noValidate
        inert={frame.sending}
      >
        {shown ? (
          <ReceiptBand receipt={receipt} state={state} photos={view.edit.photos} onView={setViewing} />
        ) : editing ? null : (
          <ReceiptCard onOpen={receipt.openGallery} />
        )}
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
        <FormTop ids={ids} state={state} errors={errors} dispatch={dispatch}>
          {paid === undefined ? null : (
            <p className={styles.paidLine}>{m.form_paid_line({ paid: formatCents(paid.paid), discounts: formatCents(paid.discounts) })}</p>
          )}
        </FormTop>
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
          <PayerCase
            id={ids.payer}
            view={view}
            state={judged}
            errors={errors}
            opener={payerOpener}
            onOpen={() => {
              setMultiple(state.coPayers.length > 0);
              payerSheet.current?.showModal();
            }}
          />
          <DayCase id={ids.date} state={state} errors={errors} today={today} dispatch={dispatch} />
        </div>
        {refunded === 0 ? null : (
          <p className={styles.note}>{refundedText(refunded, 1, { one: m.form_refunds_kept_one, many: m.form_refunds_kept })}</p>
        )}
        <ExpenseTags form={tags} state={state} dispatch={dispatch} />
        <SplitField
          view={view}
          members={members}
          state={state}
          errors={errors}
          shortName={shortName}
          dispatch={dispatch}
          splitId={ids.split}
          {...(sections === undefined ? {} : { sections })}
          onTouch={onTouch}
        />
        {state.toComplete === true ? <WaitingCard view={view} members={members} state={state} shortName={shortName} /> : null}
        <QueueErrorLine error={frame.queueError} />
        {importing ? (
          <div className={styles.actions}>
            {/* The lines read are attributed on the split's step, open once every capture is read into one order. */}
            <button className={styles.secondary} type="button" disabled={frame.sending || !readyToSplit(receipt.captures)} onClick={onSplit}>
              {m.ticket_to_split()}
            </button>
          </div>
        ) : (
          <StepActions
            state={state}
            submit={editing ? m.form_save() : addLabel(saved)}
            valid={frame.valid}
            sending={frame.sending}
            {...(gap === undefined ? {} : { gap })}
            onEqualize={() => {
              dispatch({ type: 'equalize' });
            }}
            onSplit={onSplit}
          />
        )}
      </form>
      {/* Outside the form: its buttons are not the form's own, and those who look for the avatars of « Pour qui » in the form find them alone. */}
      <PayerSheet
        dialog={payerSheet}
        opener={payerOpener}
        view={view}
        members={members}
        state={judged}
        errors={errors}
        shortName={shortName}
        dispatch={dispatch}
        multiple={multiple}
        onMultiple={() => {
          setMultiple(true);
        }}
      />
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

/** « Ajouter · 7,80 € chacun »: the part of each in equal shares; alone, or while no part can be worked out, the words only. */
function addLabel(saved: FormState): string {
  const each = eachShare(saved);
  if (each === undefined) {
    return m.form_add_equal();
  }
  return saved.checked.length === 1
    ? m.form_add()
    : each.low === each.high
      ? m.form_add_each({ amount: formatCents(each.low) })
      : m.form_add_each_range({ low: centsToInput(each.low), high: formatCents(each.high) });
}
