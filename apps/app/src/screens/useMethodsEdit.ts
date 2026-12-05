import type { MemberId, PaymentMethod } from '@la-pince/core';
import { useRef, useState } from 'react';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import type { GroupEditError } from '../sync/client.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import { useBand } from './Band.tsx';
import { useMounted } from './useMounted.ts';
import { type EditResult, type GroupView, memberOf } from './view.ts';

/** What the band of the methods says: a method removed, with the list before to put back (and why the last try to undo failed), or why a change failed. */
export type MethodsBandState =
  | { readonly kind: 'removed'; readonly title: string; readonly before: readonly PaymentMethod[]; readonly error?: string }
  | { readonly kind: 'failed'; readonly message: string };

/** The changes of a member's payment methods from their sheet: each sends the whole list, as the server replaces it. */
export interface MethodsEdit {
  readonly band: MethodsBandState | undefined;
  /** The order shown while a move is dragged or on its way, before the group answered gives it back. */
  readonly order: readonly PaymentMethod[] | undefined;
  readonly busy: boolean;
  /** Sends a list, as a new or changed method makes it, the sheet that sent it saying a failure. */
  readonly save: (methods: readonly PaymentMethod[]) => Promise<EditResult>;
  /** Removes the method at `index` at once, with « Annuler » in the band. */
  readonly remove: (index: number, title: string) => void;
  readonly undo: () => void;
  /** Shows an order while it is dragged, without sending it. */
  readonly preview: (methods: readonly PaymentMethod[] | undefined) => void;
  /** Sends an order; one sent while another is on its way waits for it, only the last one going. */
  readonly reorder: (methods: readonly PaymentMethod[]) => void;
}

/** Message under a change of the methods refused: the server's refusal of a list, which a change on another phone may have made stale. */
export function methodsErrorMessage(error: GroupEditError): string {
  return error === 'invalid_request' ? m.method_error_refused() : editErrorMessage(error);
}

/** The state of the changes of a member's methods, living with the sheet: leaving it forgets the band, which goes after `BAND_DURATION` anyway. */
export function useMethodsEdit(view: GroupView, id: MemberId): MethodsEdit {
  const [band, setBand] = useBand<MethodsBandState>();
  const [order, setOrder] = useState<readonly PaymentMethod[]>();
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  // The order waiting for the one on its way, the last one asked.
  const waiting = useRef<readonly PaymentMethod[]>(undefined);
  const sending = useRef(false);
  const current = memberOf(view, id).paymentMethods ?? [];

  const send = async (methods: readonly PaymentMethod[]): Promise<EditResult> => {
    // Held until the server answers, which goes on once the sheet is left.
    const release = holdUpdate();
    setBusy(true);
    try {
      return await view.edit.updateMember(id, { paymentMethods: [...methods] });
    } finally {
      release();
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const sendOrders = async (methods: readonly PaymentMethod[]) => {
    sending.current = true;
    let next: readonly PaymentMethod[] | undefined = methods;
    let failed: GroupEditError | undefined;
    while (next !== undefined) {
      waiting.current = undefined;
      const result = await send(next);
      failed = result.ok ? undefined : result.error;
      next = waiting.current;
    }
    sending.current = false;
    if (mounted.current) {
      setOrder(undefined);
      if (failed !== undefined) {
        setBand({ kind: 'failed', message: methodsErrorMessage(failed) });
      }
    }
  };

  return {
    band,
    order,
    busy,
    save: send,
    remove: (index, title) => {
      const before = current;
      void send(before.filter((_, position) => position !== index)).then((result) => {
        if (mounted.current) {
          setBand(result.ok ? { kind: 'removed', title, before } : { kind: 'failed', message: methodsErrorMessage(result.error) });
        }
      });
    },
    undo: () => {
      if (band?.kind !== 'removed') {
        return;
      }
      const removed = band;
      void send(removed.before).then((result) => {
        if (mounted.current) {
          setBand(result.ok ? undefined : { ...removed, error: methodsErrorMessage(result.error) });
        }
      });
    },
    preview: setOrder,
    reorder: (methods) => {
      setOrder(methods);
      if (sending.current) {
        waiting.current = methods;
        return;
      }
      void sendOrders(methods);
    },
  };
}
