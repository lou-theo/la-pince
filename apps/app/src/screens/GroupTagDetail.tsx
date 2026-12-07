import { MAX_TAG_NAME_LENGTH, type Tag, type TagType, type TagTypeId } from '@la-pince/core';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';

import { tagErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { compactDay } from '../model/dates.ts';
import { TAG_KEYWORDS } from '../model/keywords.ts';
import { expensesCarrying, expensesOf, nameTakenBy, tagUses } from '../model/tags.ts';
import type { TagError } from '../sync/client.ts';
import { EditOffline } from './EditOffline.tsx';
import emoji from './GroupEmoji.module.css';
import { TrashIcon } from './GroupEmojiDetail.tsx';
import styles from './GroupTags.module.css';
import { describeUse, TAGS_LIST, typeAddress } from './GroupTags.tsx';
import { SavedKeywords } from './KeywordTags.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import me from './Me.module.css';
import { RenameField } from './RenameField.tsx';
import { ArchiveIcon, tagColors, tagStyle } from './TagChip.tsx';
import { useBackdropClose } from './useBackdropClose.ts';
import { useMounted } from './useMounted.ts';
import { useToday } from './useToday.ts';
import type { GroupView, TagResult } from './view.ts';

/**
 * A tag of the group opened from its line (decision `docs/decisions/etiquettes.md`, point 17): its name renamed by the pencil, its type in its color
 * and how many expenses carry it, its keywords, each change saved at once, then « Archiver l'étiquette » (or « Désarchiver l'étiquette ») and
 * « Supprimer l'étiquette ». A tag deleted from this phone goes back to the list on its type; deleted from another one while it is open, or unknown
 * to the group, it says so.
 */
export function GroupTagDetail({ view, id }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const [, navigate] = useLocation();
  const tag = view.tags.find((candidate) => candidate.id === id);
  const type = view.tagTypes.find((candidate) => candidate.id === tag?.type);
  // The type of the tag whose deletion this phone sent: the group answered shows it gone before the screen leaves for that type.
  const [asked, setAsked] = useState<TagTypeId>();
  const gone = tag === undefined || type === undefined;
  useEffect(() => {
    if (gone && asked !== undefined) {
      navigate(typeAddress(asked), { replace: true });
    }
  }, [gone, asked, navigate]);
  if (gone) {
    return asked === undefined ? <Deleted /> : null;
  }
  const remove = async (): Promise<TagResult> => {
    setAsked(tag.type);
    const result = await view.edit.deleteTag(tag.id);
    // A deletion whose answer is lost may have been done: the group read again tells, and the screen leaves if it was.
    if (!result.ok && result.error !== 'network' && result.error !== 'unexpected') {
      setAsked(undefined);
    }
    return result;
  };
  return (
    <OpenTag
      key={tag.id}
      view={view}
      tag={tag}
      type={type}
      onDelete={remove}
      // A deletion whose answer was lost while the tag stays: given up once the question is closed, a deletion from another phone then said as such.
      onDeleteDismissed={() => {
        setAsked(undefined);
      }}
    />
  );
}

function OpenTag({
  view,
  tag,
  type,
  onDelete,
  onDeleteDismissed,
}: {
  readonly view: GroupView;
  readonly tag: Tag;
  readonly type: TagType;
  readonly onDelete: () => Promise<TagResult>;
  readonly onDeleteDismissed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const uses = tagUses(view.operations);
  const use = describeUse(uses, tag);
  const online = view.edit.online;
  return (
    <>
      <BackBar href={typeAddress(tag.type)} label={m.group_tag_back()} title={tag.name} />
      {online ? null : <EditOffline />}
      <div className={emoji.open}>
        <div className={emoji.headText}>
          <RenameField
            value={tag.name}
            maxLength={MAX_TAG_NAME_LENGTH}
            label={m.group_tag_rename({ name: tag.name })}
            field={m.group_tag_name()}
            taken={(text) => {
              const holder = nameTakenBy(view.tags, tag.type, text, tag.id);
              return holder === undefined
                ? undefined
                : (holder.archived ? m.group_tags_name_taken_archived : m.group_tags_name_taken)({ name: holder.name });
            }}
            online={online}
            onSave={(name) => view.edit.updateTag(tag.id, { name })}
            errorMessage={tagErrorMessage}
          >
            <span className={emoji.openName}>{tag.name}</span>
          </RenameField>
          <span className={emoji.use}>
            <span className={`${tagColors} ${styles.typeLabel ?? ''}`} style={tagStyle(type.hue)}>
              {type.name}
            </span>
            {` · ${tag.archived ? `${m.group_tags_archived_mark()} · ${use}` : use}`}
          </span>
        </div>
        <SavedKeywords
          keywords={tag.keywords}
          hint={m.group_tag_keywords_hint()}
          limits={TAG_KEYWORDS}
          online={online}
          onSave={(keywords) => view.edit.updateTag(tag.id, { keywords })}
          errorMessage={tagErrorMessage}
        />
        <Actions
          view={view}
          tag={tag}
          expenses={expensesOf(uses, tag.id)}
          opener={opener}
          onDelete={() => {
            setDeleting(true);
            dialog.current?.showModal();
          }}
        />
      </div>
      <TagDelete
        dialog={dialog}
        open={deleting}
        onClosed={() => {
          setDeleting(false);
          // Browsers give the focus back to the button by themselves; a test environment may not.
          opener.current?.focus();
        }}
        view={view}
        tag={tag}
        onDelete={onDelete}
        onDismissed={onDeleteDismissed}
      />
    </>
  );
}

/** « Archiver l'étiquette », or « Désarchiver » for an archived one, and « Supprimer l'étiquette », each with what it does; greyed without network. */
function Actions({
  view,
  tag,
  expenses,
  opener,
  onDelete,
}: {
  readonly view: GroupView;
  readonly tag: Tag;
  readonly expenses: number;
  readonly opener: RefObject<HTMLButtonElement | null>;
  readonly onDelete: () => void;
}) {
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TagError>();
  const online = view.edit.online;
  const archive = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(undefined);
    const result = await view.edit.updateTag(tag.id, { archived: !tag.archived });
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
    }
  };
  const deleteHint =
    expenses === 0
      ? m.group_tag_delete_hint_unused()
      : expenses === 1
        ? m.group_tag_delete_hint_one()
        : m.group_tag_delete_hint({ count: String(expenses) });
  return (
    <>
      {error === undefined ? null : (
        <p className={emoji.error} role="alert">
          {tagErrorMessage(error)}
        </p>
      )}
      <div className={`${me.card ?? ''} ${emoji.actions ?? ''}`}>
        <button className={emoji.action} type="button" disabled={!online} aria-busy={busy} onClick={() => void archive()}>
          <ArchiveIcon className={styles.archivedIcon} />
          <span className={emoji.actionText}>
            <span className={emoji.actionTitle}>{busy ? m.edit_sending() : tag.archived ? m.group_tag_unarchive() : m.group_tag_archive()}</span>
            <span className={emoji.actionHint}>{tag.archived ? m.group_tag_unarchive_hint() : m.group_tag_archive_hint()}</span>
          </span>
        </button>
        <button
          ref={opener}
          className={`${emoji.action ?? ''} ${emoji.danger ?? ''}`}
          type="button"
          aria-haspopup="dialog"
          disabled={!online}
          onClick={onDelete}
        >
          <TrashIcon />
          <span className={emoji.actionText}>
            <span className={emoji.actionTitle}>{m.group_tag_delete()}</span>
            <span className={emoji.actionHint}>{deleteHint}</span>
          </span>
        </button>
      </div>
    </>
  );
}

/**
 * The question asked before deleting a tag (decision `docs/decisions/etiquettes.md`, point 6), a modal dialog: a mere confirmation for a tag no
 * expense carries; otherwise, the expenses it will be taken from, by their title and day. Kept open while the deletion is sent, its refusal said in it.
 */
function TagDelete({
  dialog,
  open,
  onClosed,
  view,
  tag,
  onDelete,
  onDismissed,
}: {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly open: boolean;
  readonly onClosed: () => void;
  readonly view: GroupView;
  readonly tag: Tag;
  readonly onDelete: () => Promise<TagResult>;
  /** The deletion given up: the question closed without one on its way, or closed while it was sent and the deletion did not go. */
  readonly onDismissed: () => void;
}) {
  const backdrop = useBackdropClose(dialog);
  const mounted = useMounted();
  const today = useToday();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TagError>();
  const expenses = open ? expensesCarrying(view.operations, tag.id) : [];
  const remove = async () => {
    if (busy || !view.edit.online) {
      return;
    }
    setBusy(true);
    setError(undefined);
    const result = await onDelete();
    if (!mounted.current) {
      return;
    }
    setBusy(false);
    // A browser may close the question while it is sent (a second Escape): a refusal kept in it would show at its next opening.
    if (!result.ok && dialog.current?.open === true) {
      setError(result.error);
    } else if (!result.ok) {
      onDismissed();
    }
  };
  const close = () => {
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      className={emoji.confirm}
      aria-label={m.group_tag_delete_title({ name: tag.name })}
      onCancel={(event) => {
        if (busy) {
          event.preventDefault();
        }
      }}
      onClose={() => {
        setError(undefined);
        if (!busy) {
          onDismissed();
        }
        onClosed();
      }}
      onPointerDown={backdrop.onPointerDown}
      onClick={(event) => {
        if (!busy) {
          backdrop.onClick(event);
        }
      }}
    >
      {open ? (
        <div className={emoji.confirmContent}>
          <h2 className={emoji.confirmTitle}>{m.group_tag_delete_title({ name: tag.name })}</h2>
          <p className={emoji.confirmText}>
            {expenses.length === 0
              ? m.group_tag_delete_unused()
              : expenses.length === 1
                ? m.group_tag_delete_used_one()
                : m.group_tag_delete_used({ count: String(expenses.length) })}
          </p>
          {expenses.length === 0 ? null : (
            <ul className={styles.expenses}>
              {expenses.map((expense) => (
                <li key={expense.id} className={styles.expense}>
                  <span className={styles.expenseTitle}>{expense.title}</span>
                  <span className={styles.use}>{compactDay(expense.date, today)}</span>
                </li>
              ))}
            </ul>
          )}
          {error === undefined ? null : (
            <p className={emoji.error} role="alert">
              {tagErrorMessage(error)}
            </p>
          )}
          <div className={emoji.confirmActions}>
            <button
              className={`${layout.button ?? ''} ${emoji.deleteButton ?? ''}`}
              type="button"
              aria-disabled={busy || !view.edit.online}
              onClick={() => void remove()}
            >
              {busy ? m.edit_sending() : m.group_tag_delete_submit()}
            </button>
            <button className={emoji.cancelButton} type="button" disabled={busy} onClick={close}>
              {m.group_tag_delete_cancel()}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

/** A tag no longer in the group: deleted, from another phone or with its type, or unknown. */
function Deleted() {
  return (
    <>
      <BackBar href={TAGS_LIST} label={m.group_tag_back()} title={m.group_tags()} />
      <div className={emoji.deleted} role="status">
        <p className={emoji.deletedTitle}>{m.group_tag_deleted()}</p>
      </div>
      <Link className={layout.button} href={TAGS_LIST} replace>
        {m.group_tag_deleted_back()}
      </Link>
    </>
  );
}
