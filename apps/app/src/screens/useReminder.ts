import type { MemberId, OperationId, RemindersResponse } from '@la-pince/core';
import { useEffect, useRef, useState } from 'react';

import type { GroupView } from './view.ts';

export interface Reminder {
  /** Where those to remind stand, as the server last said it; unknown until it answers. */
  readonly state: RemindersResponse | undefined;
  /** Whether the instance sends notifications at all, as far as the phone knows. */
  readonly possible: boolean;
  readonly busy: boolean;
  /** What my last touch did: reminded someone, nobody when all already were, failed, or came after the expense changed. */
  readonly outcome: 'sent' | 'nobody' | 'failed' | 'changed' | undefined;
  readonly ask: () => void;
}

/**
 * Reminding `others`, those who miss something in an expense but who I am (decision `docs/decisions/depense-a-completer.md`, points 42 to 46). Where
 * they stand is read when the expense opens, when they change, with the network back and when the app comes back to the foreground, a day later
 * maybe. The answer to my touch is the latest: a read asked before it is dropped.
 */
export function useReminder(view: GroupView, operation: OperationId, others: readonly MemberId[]): Reminder {
  const { reminders, me } = view;
  const online = view.edit.online;
  const [state, setState] = useState<RemindersResponse>();
  const [possible, setPossible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<{ readonly outcome: Reminder['outcome']; readonly to: string }>();
  const turn = useRef(0);
  const sending = useRef(false);
  const to = others.join(' ');

  useEffect(() => {
    if (!online || to === '') {
      return undefined;
    }
    const read = async () => {
      if (sending.current || document.visibilityState === 'hidden') {
        return;
      }
      turn.current += 1;
      const mine = turn.current;
      const result = await reminders.read(operation, me);
      if (mine !== turn.current) {
        return;
      }
      if (result.ok) {
        setState(result.value);
        setPossible(true);
      } else if (result.error === 'notifications_disabled') {
        setPossible(false);
      }
    };
    const onVisible = () => void read();
    onVisible();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      turn.current += 1;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reminders, operation, me, to, online]);

  const send = async () => {
    // Read here rather than from `busy`: a double touch comes before the screen is drawn again.
    if (sending.current || !online) {
      return;
    }
    sending.current = true;
    turn.current += 1;
    setBusy(true);
    setTold(undefined);
    const result = await reminders.send(operation, me);
    sending.current = false;
    setBusy(false);
    if (result.ok) {
      setState(result.value);
      setTold({ outcome: result.value.sent > 0 ? 'sent' : 'nobody', to });
    } else if (result.error === 'notifications_disabled') {
      setPossible(false);
    } else {
      setTold({ outcome: result.error === 'operation_not_waiting' ? 'changed' : 'failed', to });
    }
  };

  // What a touch did says nothing of those who miss something since.
  return { state, possible, busy, outcome: told?.to === to ? told.outcome : undefined, ask: () => void send() };
}
