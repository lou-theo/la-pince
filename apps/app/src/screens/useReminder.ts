import type { MemberId, OperationId, RemindersResponse } from '@la-pince/core';
import { useEffect, useRef, useState } from 'react';

import type { GroupView } from './view.ts';

type Outcome = 'sent' | 'nobody' | 'failed' | 'changed';

// The day a reminder counts for, the server's (UTC).
const today = () => Math.floor(Date.now() / 86_400_000);

export interface Reminder {
  /** Where those to remind stand, as the server last said it; unknown until it answers. */
  readonly state: RemindersResponse | undefined;
  /** Whether the instance sends notifications at all, as far as the phone knows. */
  readonly possible: boolean;
  readonly busy: boolean;
  /** What my last touch of the day did: reminded someone, nobody when all already were, was not confirmed, or came after the expense changed. */
  readonly outcome: Outcome | undefined;
  readonly ask: () => void;
}

/**
 * Reminding `others`, those who miss something in an expense but who I am (decision `docs/decisions/depense-a-completer.md`, points 42 to 46). Where
 * they stand is read when the expense opens, when they change, with the network back and when the app comes back to the foreground, a day later
 * maybe. The answer to my touch is the latest: a read asked before it is dropped, one due during it waits for its end. What is known is of those it was
 * asked for, and says nothing of others.
 */
export function useReminder(view: GroupView, operation: OperationId, others: readonly MemberId[]): Reminder {
  const { reminders, me } = view;
  const online = view.edit.online;
  const [known, setKnown] = useState<{ readonly state: RemindersResponse; readonly to: string; readonly day: number }>();
  const [possible, setPossible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<{ readonly outcome: Outcome; readonly to: string; readonly day: number }>();
  const [round, setRound] = useState(0);
  const turn = useRef(0);
  const sending = useRef(false);
  const missed = useRef(false);
  const to = others.join(' ');

  useEffect(() => {
    if (!online || to === '') {
      return undefined;
    }
    const read = async () => {
      if (document.visibilityState === 'hidden') {
        return;
      }
      if (sending.current) {
        missed.current = true;
        return;
      }
      const afterTouch = missed.current;
      missed.current = false;
      turn.current += 1;
      const mine = turn.current;
      const result = await reminders.read(operation, me);
      if (mine !== turn.current) {
        return;
      }
      if (result.ok) {
        setKnown({ state: result.value, to, day: today() });
        setPossible(true);
        // A failure told before is out of date, unless it was only just told; what a touch sent is not.
        if (!afterTouch) {
          setTold((last) => (last?.outcome === 'sent' || last?.outcome === 'nobody' ? last : undefined));
        }
      } else if (result.error === 'notifications_disabled') {
        setPossible(false);
      }
    };
    const readNow = () => void read();
    readNow();
    document.addEventListener('visibilitychange', readNow);
    return () => {
      turn.current += 1;
      document.removeEventListener('visibilitychange', readNow);
    };
  }, [reminders, operation, me, to, online, round]);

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
    const tell = (outcome: Outcome) => {
      setTold({ outcome, to, day: today() });
    };
    sending.current = false;
    setBusy(false);
    if (result.ok) {
      setKnown({ state: result.value, to, day: today() });
      tell(result.value.sent > 0 ? 'sent' : 'nobody');
    } else if (result.error === 'notifications_disabled') {
      setPossible(false);
    } else {
      tell(result.error === 'operation_not_waiting' ? 'changed' : 'failed');
    }
    if (missed.current) {
      setRound((last) => last + 1);
    }
  };

  return {
    state: known?.to === to && known.day === today() ? known.state : undefined,
    possible,
    busy,
    outcome: told?.to === to && told.day === today() ? told.outcome : undefined,
    ask: () => void send(),
  };
}
