import { type ReactNode, useEffect, useRef } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import confirm from './ConfirmSheet.module.css';
import { ConfirmButtons, ConfirmSheet } from './ConfirmSheet.tsx';

/**
 * Asks before giving up what is typed and not saved yet: leaving a form whose content changed, taking out what was read on a receipt. Opened as it
 * mounts, a `question` of `ConfirmSheet`, its button in the accent colour unless `tone` says otherwise. `onKeep` answers « Annuler », the backdrop and
 * Escape; `other`, what may be done instead. Each answer is called in the touch that gives it: a browser opens the gallery only then.
 */
export function DiscardSheet({
  title,
  text,
  submit,
  tone = 'accent',
  keep,
  other,
  onDiscard,
  onKeep,
}: {
  readonly title?: string;
  readonly text?: string;
  readonly submit?: string;
  /** Red when the answer takes out something saved, as a capture lost of a saved expense. */
  readonly tone?: 'danger' | 'accent';
  readonly keep?: string;
  readonly other?: { readonly label: string; readonly onClick: () => void };
  readonly onDiscard: () => void;
  readonly onKeep: () => void;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  // The caller takes the sheet away as it is answered; a close that follows, the answer is already given.
  const answered = useRef(false);
  const answer = (then: () => void) => () => {
    if (!answered.current) {
      answered.current = true;
      then();
    }
  };
  return (
    <ConfirmSheet dialog={dialog} title={title ?? m.form_discard_title()} question busy={false} onClosed={answer(onKeep)}>
      <p className={confirm.text}>{text ?? m.form_discard_text()}</p>
      <ConfirmButtons
        submit={submit ?? m.form_discard_yes()}
        tone={tone}
        {...(other === undefined ? {} : { other: { label: other.label, onClick: answer(other.onClick) } })}
        cancel={keep ?? m.form_discard_no()}
        busy={false}
        onSubmit={answer(onDiscard)}
        onCancel={answer(onKeep)}
      />
    </ConfirmSheet>
  );
}
