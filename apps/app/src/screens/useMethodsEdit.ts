import type { MemberId, PaymentMethod } from '@la-pince/core';
import { useRef, useState } from 'react';

import { editErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { findMethod } from '../model/paymentMethods.ts';
import type { GroupEditError } from '../sync/client.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import { useBand } from './Band.tsx';
import { useMounted } from './useMounted.ts';
import { type EditResult, type GroupView, memberOf } from './view.ts';

/** What the band of the methods says: a method removed, with where it was to put it back (and why the last try to undo failed), or why a change failed. */
export type MethodsBandState =
  | { readonly kind: 'removed'; readonly title: string; readonly method: PaymentMethod; readonly at: number; readonly error?: string }
  | { readonly kind: 'failed'; readonly message: string };

/** The changes of a member's payment methods from their sheet: each sends the whole list, as the server replaces it. */
export interface MethodsEdit {
  readonly band: MethodsBandState | undefined;
  /** The order shown while a move is dragged or on its way, before the group answered gives it back. */
  readonly order: readonly PaymentMethod[] | undefined;
  readonly busy: boolean;
  /** Sends a list, as a new or changed method makes it, the sheet that sent it saying a failure. */
  readonly save: (methods: readonly PaymentMethod[]) => Promise<EditResult>;
  /** Removes a method opened at `at`, found again by its value, at once, with « Annuler » in the band. */
  readonly remove: (method: PaymentMethod, at: number, title: string) => void;
  readonly undo: () => void;
  /** Shows an order while it is dragged, without sending it; none while another change is on its way. */
  readonly preview: (methods: readonly PaymentMethod[] | undefined) => void;
  /**
   * Sends an order; one sent while another is on its way waits for it, only the last one going. Ignored while another change is on its way, the
   * order shown not having it yet: false then, the order shown going back to the group's.
   */
  readonly reorder: (methods: readonly PaymentMethod[]) => boolean;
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
  // A change other than an order on its way, whose list the order asked would undo.
  const changing = useRef(false);
  const current = memberOf(view, id).paymentMethods ?? [];

  const send = async (methods: readonly PaymentMethod[]): Promise<EditResult> => {
    // Held until the server answers, which goes on once the sheet is left.
    const release = holdUpdate();
    try {
      return await view.edit.updateMember(id, { paymentMethods: [...methods] });
    } finally {
      release();
    }
  };

  // Busy from the first request of a change to its last, the orders waiting included: the list of another change sent meanwhile would undo it.
  const during = async <T>(run: () => Promise<T>): Promise<T> => {
    setBusy(true);
    try {
      return await run();
    } finally {
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const save = async (methods: readonly PaymentMethod[]): Promise<EditResult> => {
    changing.current = true;
    try {
      return await during(() => send(methods));
    } finally {
      changing.current = false;
    }
  };

  const sendOrders = async (methods: readonly PaymentMethod[]) => {
    sending.current = true;
    const failed = await during(async () => {
      let next: readonly PaymentMethod[] | undefined = methods;
      let last: GroupEditError | undefined;
      while (next !== undefined) {
        waiting.current = undefined;
        const result = await send(next);
        last = result.ok ? undefined : result.error;
        next = waiting.current;
      }
      return last;
    });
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
    save,
    remove: (method, at, title) => {
      const found = findMethod(current, method, at);
      if (found === -1) {
        // Changed or removed on another phone since the sheet opened.
        setBand({ kind: 'failed', message: m.method_error_refused() });
        return;
      }
      void save(current.filter((_, position) => position !== found)).then((result) => {
        if (mounted.current) {
          setBand(result.ok ? { kind: 'removed', title, method, at: found } : { kind: 'failed', message: methodsErrorMessage(result.error) });
        }
      });
    },
    undo: () => {
      if (band?.kind !== 'removed') {
        return;
      }
      const removed = band;
      // Put back into the list as it is now, which may have changed since, here or on another phone.
      const list = [...current];
      list.splice(Math.min(removed.at, list.length), 0, removed.method);
      void save(list).then((result) => {
        if (mounted.current) {
          setBand(result.ok ? undefined : { ...removed, error: methodsErrorMessage(result.error) });
        }
      });
    },
    preview: (methods) => {
      setOrder(changing.current ? undefined : methods);
    },
    reorder: (methods) => {
      if (changing.current) {
        setOrder(undefined);
        return false;
      }
      setOrder(methods);
      if (sending.current) {
        waiting.current = methods;
      } else {
        void sendOrders(methods);
      }
      return true;
    },
  };
}
