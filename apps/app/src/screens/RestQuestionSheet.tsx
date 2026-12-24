import type { MemberId } from '@la-pince/core';
import { type ReactNode, useEffect, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { typedCents } from '../model/operationForm.ts';
import type { RestQuestion } from '../model/restQuestion.ts';
import confirm from './ConfirmSheet.module.css';
import { ConfirmSheet } from './ConfirmSheet.tsx';
import formStyles from './OperationForm.module.css';
import { type GroupView, joinNames, meLast, shortName } from './view.ts';

interface RestQuestionSheetProps {
  readonly view: GroupView;
  readonly question: RestQuestion;
  /** Whether the expense is already saved: its buttons save it instead of adding it. */
  readonly editing: boolean;
  /** How many members share the expense. */
  readonly count: number;
  readonly onAnswer: (answer: 'shared' | 'waiting') => void;
  /** Back to the split, to say the rest there. */
  readonly onContinue: () => void;
  /** Called once the sheet has closed: what was typed is as it was. */
  readonly onClosed: () => void;
}

/** Who is meant, as the messages of one, of several, of me alone and of me among others say it. */
interface Said {
  readonly one: (names: { names: string }) => string;
  readonly several: (names: { names: string }) => string;
  readonly me: () => string;
  readonly us: (names: { names: string }) => string;
}

function said(view: GroupView, members: readonly MemberId[], { one, several, me, us }: Said): string {
  const names = namesOf(view, members);
  if (members.includes(view.me)) {
    return members.length === 1 ? me() : us({ names });
  }
  return (members.length === 1 ? one : several)({ names });
}

const namesOf = (view: GroupView, members: readonly MemberId[]) =>
  joinNames(meLast(view, members).map((member) => shortName(view, member, 'object')));

const nothingYet = (view: GroupView, members: readonly MemberId[]) =>
  said(view, members, { one: m.rest_nothing_one, several: m.rest_nothing, me: m.rest_nothing_me, us: m.rest_nothing_us });

function titleOf(view: GroupView, question: RestQuestion): string {
  switch (question.kind) {
    case 'dishes':
      return question.count === 1 ? m.rest_dishes_one() : m.rest_dishes({ count: String(question.count) });
    case 'discounts':
      return question.count === 1
        ? m.rest_discount({ amount: formatCents(typedCents(question.amount) ?? 0) })
        : m.rest_discounts({ count: String(question.count) });
    case 'people':
      if (question.members.length > 1) {
        return m.rest_people({ count: String(question.members.length) });
      }
      return question.members.includes(view.me) ? m.rest_people_me() : m.rest_people_one({ name: namesOf(view, question.members) });
    case 'rest':
      return m.form_unassigned({ amount: formatCents(question.amount) });
    case 'nothing':
      return question.fees
        ? said(view, question.members, { one: m.rest_fees_one, several: m.rest_fees, me: m.rest_fees_me, us: m.rest_fees_us })
        : nothingYet(view, question.members);
  }
}

function textOf(view: GroupView, question: RestQuestion): string | undefined {
  switch (question.kind) {
    case 'dishes':
    case 'discounts':
      if (question.waiting === undefined) {
        return question.kind === 'dishes' && question.discounts ? m.rest_in_shares_discounts() : m.rest_in_shares();
      }
      return question.missing.length === 0 ? undefined : `${nothingYet(view, question.missing)}.`;
    case 'people':
      return m.rest_people_text({ amount: formatCents(question.amount), names: namesOf(view, question.members) });
    case 'rest':
      return question.typed ? m.rest_left_typed() : m.rest_left_taken();
    case 'nothing':
      return m.rest_nothing_text();
  }
}

/** The label of the answer that gives out what is left and saves. */
function sharedLabel(view: GroupView, question: RestQuestion, count: number, editing: boolean): string {
  const andSave = (action: string) => (editing ? m.rest_and_save : m.rest_and_add)({ action });
  const members = String(count);
  switch (question.kind) {
    case 'dishes':
      if (question.discounts) {
        return andSave(m.rest_share_all({ members }));
      }
      return andSave(question.count === 1 ? m.ticket_share_one({ members }) : m.ticket_share({ count: String(question.count), members }));
    case 'discounts':
      return andSave((question.count === 1 ? m.rest_share_discount : m.rest_share_discounts)({ members }));
    case 'people': {
      const [only, ...others] = question.members;
      if (only === undefined || others.length > 0) {
        return m.rest_share_equally();
      }
      return only === view.me ? m.form_take_rest() : m.form_give_rest({ name: shortName(view, only) });
    }
    case 'rest':
      return andSave(m.form_share_rest({ count: members }));
    case 'nothing':
      return editing ? m.rest_save_anyway() : m.rest_add_anyway();
  }
}

/** The answers in their order, the first one green: what is most likely meant; `continue` goes back to the split. */
function answersOf({ kind, shared, waiting }: RestQuestion): readonly ('shared' | 'waiting' | 'continue')[] {
  const give = shared === undefined ? [] : (['shared'] as const);
  const wait = waiting === undefined ? [] : (['waiting'] as const);
  switch (kind) {
    case 'dishes':
    case 'discounts':
      return [...give, ...wait, 'continue'];
    case 'people':
      return give.length === 0 ? [...wait, 'continue'] : [...give, ...wait];
    case 'rest':
      return [...give, 'continue', ...wait];
    case 'nothing':
      return [...wait, ...(give.length === 0 ? (['continue'] as const) : give)];
  }
}

/**
 * What the expense about to be saved leaves to nobody, asked over its form as it mounts (`restQuestion`). Nothing is saved without a touch on an
 * answer: Escape, the backdrop or going back to the split leave the form as it was.
 */
export function RestQuestionSheet({ view, question, editing, count, onAnswer, onContinue, onClosed }: RestQuestionSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  // « Les laisser compléter » only when the expense would then wait for each of them, and not for me.
  const leavesThem =
    question.kind === 'people' &&
    question.members.length > 1 &&
    !question.members.includes(view.me) &&
    question.members.every((member) => question.missing.includes(member));
  const labels = {
    shared: () => sharedLabel(view, question, count, editing),
    waiting: () => (leavesThem ? m.rest_leave_them() : m.rest_save_to_complete()),
    continue: () => (question.kind === 'rest' ? m.rest_correct() : m.rest_continue()),
  };
  const text = textOf(view, question);
  return (
    <ConfirmSheet dialog={dialog} title={titleOf(view, question)} question busy={false} onClosed={onClosed}>
      {text === undefined ? null : <p className={confirm.text}>{text}</p>}
      {answersOf(question).map((answer, rank) => (
        <button
          key={answer}
          className={`${(rank === 0 ? formStyles.primary : formStyles.secondary) ?? ''} ${confirm.submit ?? ''}`}
          type="button"
          onClick={() => {
            if (answer === 'continue') {
              dialog.current?.close();
              onContinue();
            } else {
              onAnswer(answer);
            }
          }}
        >
          {labels[answer]()}
        </button>
      ))}
    </ConfirmSheet>
  );
}
