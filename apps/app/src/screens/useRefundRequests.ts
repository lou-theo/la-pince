import type { DebtorRequest, MemberId } from '@la-pince/core';
import { useEffect, useRef, useState } from 'react';

import { type RequestLink, requestLink } from '../model/refundRequests.ts';
import type { GroupView } from './view.ts';

// The day a request counts for, the server's (UTC).
const today = () => Math.floor(Date.now() / 86_400_000);

export interface RefundRequests {
  /** The link under a debtor's name; none until the server named them today. */
  readonly linkOf: (debtor: MemberId) => RequestLink | undefined;
  /** A request to this debtor waits for the server's answer. */
  readonly busy: (debtor: MemberId) => boolean;
  readonly ask: (debtor: MemberId) => void;
}

/**
 * My requests to `debtors`, those who owe me by the suggested transfers (docs/decisions/demande-de-remboursement.md). Where they stand is read when my
 * sheet opens, when the debtors change, with the network back and when the app comes back to the foreground, a day later maybe; an instance without
 * notifications answers nothing to show. A read asked during a request waits for its end, and one answered after a request is dropped. A request the
 * server refuses because the debtor owes me nothing reads the group again (`GroupScreen`) and my requests too.
 */
export function useRefundRequests(view: GroupView, debtors: readonly MemberId[]): RefundRequests {
  const { refundRequests, me } = view;
  const online = view.edit.online;
  // By debtor, for the day: a line read for the debtors of before still says where that debtor stands.
  const [known, setKnown] = useState<{ readonly lines: ReadonlyMap<MemberId, DebtorRequest>; readonly day: number }>();
  const [sending, setSending] = useState<ReadonlySet<MemberId>>(() => new Set());
  const [failed, setFailed] = useState<{ readonly debtors: ReadonlySet<MemberId>; readonly day: number }>();
  const [round, setRound] = useState(0);
  const turn = useRef(0);
  const sendingNow = useRef(new Set<MemberId>());
  const missed = useRef(false);
  // Sorted: the debtors follow their amounts, whose order alone changes nothing to read.
  const to = debtors.toSorted().join(' ');

  useEffect(() => {
    if (!online || to === '') {
      return undefined;
    }
    const read = async () => {
      if (document.visibilityState === 'hidden') {
        return;
      }
      if (sendingNow.current.size > 0) {
        missed.current = true;
        return;
      }
      turn.current += 1;
      const mine = turn.current;
      const result = await refundRequests.read(me);
      if (mine !== turn.current) {
        return;
      }
      if (result.ok) {
        setKnown({ lines: new Map(result.value.debtors.map((line) => [line.debtor, line])), day: today() });
      } else if (result.error === 'notifications_disabled') {
        setKnown(undefined);
      }
    };
    const readNow = () => void read();
    readNow();
    document.addEventListener('visibilitychange', readNow);
    return () => {
      turn.current += 1;
      document.removeEventListener('visibilitychange', readNow);
    };
  }, [refundRequests, me, to, online, round]);

  const send = async (debtor: MemberId) => {
    // Read here rather than from `sending`: a double touch comes before the screen is drawn again.
    if (!online || sendingNow.current.has(debtor)) {
      return;
    }
    sendingNow.current.add(debtor);
    turn.current += 1;
    setSending(new Set(sendingNow.current));
    const result = await refundRequests.send(me, debtor);
    sendingNow.current.delete(debtor);
    setSending(new Set(sendingNow.current));
    const day = today();
    const failedNow = (on: boolean) => {
      setFailed((last) => {
        const kept = new Set(last?.day === day ? last.debtors : []);
        if (on) {
          kept.add(debtor);
        } else {
          kept.delete(debtor);
        }
        return { debtors: kept, day };
      });
    };
    if (result.ok) {
      const line = result.value;
      if (known?.day === day) {
        setKnown((last) => (last?.day === day ? { ...last, lines: new Map([...last.lines, [debtor, line]]) } : last));
      } else {
        // Read a day before: the others are read again.
        missed.current = true;
      }
      failedNow(false);
    } else if (result.error === 'notifications_disabled') {
      setKnown(undefined);
    } else if (result.error === 'refund_not_owed') {
      failedNow(false);
      missed.current = true;
    } else {
      failedNow(true);
    }
    if (missed.current && sendingNow.current.size === 0) {
      missed.current = false;
      setRound((last) => last + 1);
    }
  };

  const current = known?.day === today() ? known.lines : undefined;
  const failedToday = failed?.day === today() ? failed.debtors : undefined;
  return {
    linkOf: (debtor) => requestLink(current?.get(debtor), failedToday?.has(debtor) === true),
    busy: (debtor) => sending.has(debtor),
    ask: (debtor) => void send(debtor),
  };
}
