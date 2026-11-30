import { type MemberId, revisionIdSchema } from '@la-pince/core';
import { type ReactNode, useId, useState } from 'react';
import { Link, useLocation } from 'wouter';

import { queueErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { formatDay } from '../model/dates.ts';
import { iconOf } from '../model/emojiDisplay.ts';
import { myPayment, type OperationView } from '../model/group.ts';
import { formatCents } from '../model/money.ts';
import { deletionOf } from '../model/operationForm.ts';
import type { QueueError } from '../sync/groupStore.ts';
import { holdUpdate } from '../update/appUpdate.ts';
import { OperationEmoji } from './EmojiGlyph.tsx';
import layout from './Layout.module.css';
import styles from './Operations.module.css';
import { useMounted } from './useMounted.ts';
import { type GroupView, inGroupOrder, meLast, payersInOrder, sharesInOrder, who } from './view.ts';

/** One operation: its amount, who paid, what each paid when they are several, and the share of each member involved, in the order members were added. */
export function OperationDetail({ view, id }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const splitTitle = useId();
  const itemsTitle = useId();
  const paymentsTitle = useId();
  const [, navigate] = useLocation();
  // The detail outlives its deletion button, which goes as soon as the deletion is queued: it leads back to the list, unless the person left.
  const mounted = useMounted();
  const operation = view.operations.find((candidate) => candidate.id === id);
  const back = (
    <Link className={layout.link} href="/">
      {m.operation_back()}
    </Link>
  );
  if (operation === undefined) {
    return (
      <>
        <p className={layout.muted}>{m.operation_not_found()}</p>
        {back}
      </>
    );
  }
  const shares = sharesInOrder(view, operation);
  // Display only: the shares above come from the effect, which already counts these amounts.
  const items = operation.entry.version === 2 ? (operation.entry.items ?? []) : [];
  const namesOf = (members: readonly MemberId[]) =>
    meLast(
      view,
      inGroupOrder(view, members, (member) => member),
    ).map((member) => view.nameOf(member));
  return (
    <article className={styles.detail}>
      {back}
      <header className={styles.detailHeader}>
        <p className={layout.muted}>{operation.kind === 'reimbursement' ? m.operation_reimbursement() : formatDay(operation.date)}</p>
        <div className={styles.titleLine}>
          <span className={styles.emoji}>
            <OperationEmoji operation={operation} view={view} icon={iconOf(view.icon, view.groupEmoji)} />
          </span>
          <h2 className={layout.title}>{operation.title}</h2>
        </div>
        <p className={styles.bigAmount}>
          <span className={layout.visuallyHidden}>{m.operation_total()} </span>
          {formatCents(operation.effect.total)}
        </p>
        <p>{who(view, operation)}</p>
        {operation.pending ? <p className={styles.pending}>{m.operation_pending()}</p> : null}
        {operation.kind === 'reimbursement' ? <p className={layout.muted}>{formatDay(operation.date)}</p> : null}
        {operation.author === undefined ? null : <p className={layout.muted}>{m.operation_entered_by({ name: view.nameOf(operation.author) })}</p>}
      </header>
      {operation.effect.payments.length > 1 ? (
        <section className={styles.detailSection} aria-labelledby={paymentsTitle}>
          <h3 id={paymentsTitle} className={styles.sectionTitle}>
            {m.operation_payments()}
          </h3>
          <ul className={styles.lines}>
            {payersInOrder(view, operation).map((member) => (
              <li key={member} className={member === view.me ? styles.mine : undefined}>
                <span>{view.nameOf(member)}</span>
                <span>{formatCents(myPayment(operation.effect, member))}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {/* A reimbursement to a single member says it all in its title line. */}
      {operation.kind === 'expense' || shares.length > 1 ? (
        <section className={styles.detailSection} aria-labelledby={splitTitle}>
          <h3 id={splitTitle} className={styles.sectionTitle}>
            {m.operation_split()}
          </h3>
          <ul className={styles.lines}>
            {shares.map((share) => (
              <li key={share.member} className={share.member === view.me ? styles.mine : undefined}>
                <span>{view.nameOf(share.member)}</span>
                <span>{formatCents(share.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {items.length > 0 ? (
        <section className={styles.detailSection} aria-labelledby={itemsTitle}>
          <h3 id={itemsTitle} className={styles.sectionTitle}>
            {m.operation_items()}
          </h3>
          <ul className={styles.lines}>
            {items.map((item, index) => (
              // eslint-disable-next-line react-x/no-array-index-key -- two separate amounts may be identical, and the list never reorders.
              <li key={index}>
                <span>
                  {item.label ?? m.operation_item_unnamed()}
                  <span className={styles.itemMembers}>{namesOf(item.members).join(', ')}</span>
                </span>
                <span>{formatCents(item.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className={layout.actions}>
        <Link className={layout.button} href={`/operations/${operation.id}/modifier`}>
          {m.operation_edit()}
        </Link>
        <Delete
          view={view}
          operation={operation}
          onDeleted={() => {
            if (mounted.current) {
              navigate('/', { replace: true });
            }
          }}
        />
      </div>
    </article>
  );
}

/** Deletion asks once more, since it reaches every phone of the group. */
function Delete({ view, operation, onDeleted }: { readonly view: GroupView; readonly operation: OperationView; readonly onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<QueueError>();
  if (!asking) {
    return (
      <button
        className={layout.link}
        type="button"
        onClick={() => {
          setAsking(true);
        }}
      >
        {m.operation_delete()}
      </button>
    );
  }
  const confirm = async () => {
    setSending(true);
    setError(undefined);
    const release = holdUpdate();
    const result = await view
      .enqueue(deletionOf(operation, { revisionId: revisionIdSchema.parse(crypto.randomUUID()), author: view.me }))
      .finally(release);
    setSending(false);
    if (result.ok) {
      onDeleted();
    } else {
      setError(result.error);
    }
  };
  return (
    <div className={styles.confirm}>
      <p>{m.operation_delete_confirm({ title: operation.title })}</p>
      <div className={layout.actions}>
        <button className={`${layout.button ?? ''} ${styles.danger ?? ''}`} type="button" disabled={sending} onClick={() => void confirm()}>
          {sending ? m.operation_deleting() : m.operation_delete_yes()}
        </button>
        {sending ? null : (
          <button
            className={layout.link}
            type="button"
            onClick={() => {
              setAsking(false);
            }}
          >
            {m.operation_delete_no()}
          </button>
        )}
      </div>
      {error === undefined ? null : (
        <p className={layout.error} role="alert">
          {queueErrorMessage(error)}
        </p>
      )}
    </div>
  );
}
