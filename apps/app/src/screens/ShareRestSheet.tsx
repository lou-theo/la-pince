import { revisionIdSchema } from '@la-pince/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { formatCents } from '../model/money.ts';
import { type FormState, readForm } from '../model/operationForm.ts';
import type { QueueError } from '../sync/groupStore.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import confirm from './ConfirmSheet.module.css';
import { ConfirmButtons, ConfirmSheet } from './ConfirmSheet.tsx';
import sheet from './Me.module.css';
import type { GroupView } from './view.ts';

/**
 * « Partager 4,70 € à 4 ? », opened as it mounts: what each would get, and that the expense then counts in the balances. `shared` is the expense as it
 * would be (`sharedRest`), from its version on screen when confirmed. Once queued, the expense has nothing left to share: the detail takes the sheet
 * away, and the button that opened it.
 */
export function ShareRestSheet({
  view,
  shared,
  rest,
  onClosed,
  onFocusLost,
}: {
  readonly view: GroupView;
  readonly shared: FormState;
  readonly rest: number;
  readonly onClosed: () => void;
  /** Called once the sheet is gone with nothing left in focus. */
  readonly onFocusLost: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<QueueError>();
  // A state is read at the next render: a second touch in the same frame would get through it.
  const working = useRef(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const focusLost = useRef(onFocusLost);
  useEffect(
    () => () => {
      if (document.activeElement === document.body) {
        focusLost.current();
      }
    },
    [],
  );
  const count = shared.checked.length;
  const [low, high] = [Math.floor(rest / count), Math.ceil(rest / count)].map(formatCents) as [string, string];
  const share = async () => {
    const operation = readForm(shared, { revisionId: revisionIdSchema.parse(crypto.randomUUID()), author: view.me });
    if (working.current || !operation.ok) {
      return;
    }
    working.current = true;
    setSending(true);
    setError(undefined);
    const result = await view.enqueue(operation.value).finally(holdUpdate());
    working.current = false;
    setSending(false);
    if (result.ok) {
      dialog.current?.close();
    } else {
      setError(result.error);
    }
  };
  return (
    <ConfirmSheet dialog={dialog} title={m.share_rest_title({ amount: formatCents(rest), count: String(count) })} busy={sending} onClosed={onClosed}>
      <p className={confirm.text}>{m.share_rest_text({ each: low === high ? low : m.form_each_range({ low, high }) })}</p>
      {error === undefined ? null : (
        <p className={sheet.error} role="alert">
          {queueErrorMessage(error)}
        </p>
      )}
      <ConfirmButtons
        submit={sending ? m.form_saving() : m.form_share_rest({ count: String(count) })}
        tone="accent"
        busy={sending}
        onSubmit={() => void share()}
        onCancel={() => {
          dialog.current?.close();
        }}
      />
    </ConfirmSheet>
  );
}
