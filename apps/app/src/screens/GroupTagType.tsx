import { MAX_TAG_NAME_LENGTH, type TagType } from '@la-pince/core';
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';

import { tagErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { byName, liveTagsOf } from '../model/tags.ts';
import { expensesOfType, hueGradient, markRows, startHue, typeNameTakenBy } from '../model/tagTypes.ts';
import type { TagError } from '../sync/client.ts';
import confirm from './ConfirmSheet.module.css';
import { DeleteQuestion } from './DeleteQuestion.tsx';
import { EditOffline } from './EditOffline.tsx';
import emoji from './GroupEmoji.module.css';
import { TrashIcon } from './GroupEmojiDetail.tsx';
import { TAGS_LIST, typeAddress } from './GroupTags.tsx';
import styles from './GroupTagType.module.css';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import me from './Me.module.css';
import { RenameField } from './RenameField.tsx';
import { TagChip, tagColors, TagLabel, tagStyle } from './TagChip.tsx';
import { useCreateTagType } from './useCreateTag.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView, TagResult } from './view.ts';

/**
 * The settings of a type of tag (decision `docs/decisions/etiquettes.md`, point 17), open by « … » on its head in the list: its name renamed by the
 * pencil, its hue on a slider above which the other types stand, its three looks, and « Supprimer le type ». A type deleted from this phone goes back
 * to the list; deleted from another one while it is open, or unknown, it says so.
 */
export function GroupTagType({ view, id }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const [, navigate] = useLocation();
  const type = view.tagTypes.find((candidate) => candidate.id === id);
  // Set once this phone sent the deletion: the group answered shows the type gone before the screen leaves.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (type === undefined && asked) {
      navigate(TAGS_LIST, { replace: true });
    }
  }, [type, asked, navigate]);
  if (type === undefined) {
    return asked ? null : <Deleted />;
  }
  const remove = async (): Promise<TagResult> => {
    setAsked(true);
    const result = await view.edit.deleteTagType(type.id);
    // A deletion whose answer is lost may have been done: the group read again tells, and the screen leaves if it was.
    if (!result.ok && result.error !== 'network' && result.error !== 'unexpected') {
      setAsked(false);
    }
    return result;
  };
  return (
    <OpenType
      key={type.id}
      view={view}
      type={type}
      onDelete={remove}
      onDeleteDismissed={() => {
        setAsked(false);
      }}
    />
  );
}

function OpenType({
  view,
  type,
  onDelete,
  onDeleteDismissed,
}: {
  readonly view: GroupView;
  readonly type: TagType;
  readonly onDelete: () => Promise<TagResult>;
  readonly onDeleteDismissed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [hue, setHue] = useState<number>();
  const [error, setError] = useState<TagError>();
  // Counts the moves of the thumb: an answer only settles the slider when no move came after the hue it sent.
  const moves = useRef(0);
  const mounted = useMounted();
  const online = view.edit.online;
  const shown = hue ?? type.hue;
  const tags = view.tags.filter((tag) => tag.type === type.id);
  const expenses = expensesOfType(view.alive, type.id);
  // The hue is saved once the thumb is let go; the group's answer then shows it, or the slider goes back to the hue saved.
  const saveHue = async (value: number) => {
    const move = moves.current;
    setError(undefined);
    const result = await view.edit.updateTagType(type.id, { hue: value });
    if (!mounted.current || move !== moves.current) {
      return;
    }
    setHue(undefined);
    setError(result.ok ? undefined : result.error);
  };
  return (
    <>
      <BackBar href={typeAddress(type.id)} label={m.group_tag_back()} title={type.name} />
      {online ? null : <EditOffline />}
      <div className={styles.settings}>
        <div className={styles.field}>
          <span className={styles.fieldLabel} aria-hidden="true">
            {m.tag_type_name()}
          </span>
          <RenameField
            value={type.name}
            maxLength={MAX_TAG_NAME_LENGTH}
            label={m.tag_type_rename({ name: type.name })}
            field={m.tag_type_name()}
            taken={(text) => {
              const holder = typeNameTakenBy(view.tagTypes, text, type.id);
              return holder === undefined ? undefined : m.tag_type_name_taken({ name: holder.name });
            }}
            online={online}
            onSave={(name) => view.edit.updateTagType(type.id, { name })}
            errorMessage={tagErrorMessage}
          >
            <span className={styles.name}>{type.name}</span>
          </RenameField>
        </div>
        <HuePicker
          hue={shown}
          others={view.tagTypes.filter((other) => other.id !== type.id)}
          disabled={!online}
          onMove={(value) => {
            moves.current += 1;
            setHue(value);
          }}
          onRelease={(value) => void saveHue(value)}
        />
        {error === undefined ? null : (
          <p className={emoji.error} role="alert">
            {tagErrorMessage(error)}
          </p>
        )}
        <Preview hue={shown} name={liveTagsOf(view.tags, type.id)[0]?.name ?? type.name} />
        <div className={`${me.card ?? ''} ${emoji.actions ?? ''}`}>
          <button
            ref={opener}
            className={`${emoji.action ?? ''} ${emoji.danger ?? ''}`}
            type="button"
            aria-haspopup="dialog"
            disabled={!online}
            onClick={() => {
              setDeleting(true);
              dialog.current?.showModal();
            }}
          >
            <TrashIcon />
            <span className={emoji.actionText}>
              <span className={emoji.actionTitle}>{m.tag_type_delete()}</span>
              <span
                className={emoji.actionHint}
              >{`${countOf(tags.length, m.tag_type_tags_none(), m.tag_type_tags_one(), m.tag_type_tags)}, ${countOf(expenses, m.tag_type_expenses_none(), m.group_emoji_expenses_one(), m.group_emoji_expenses)}`}</span>
            </span>
          </button>
        </div>
      </div>
      <TypeDelete
        dialog={dialog}
        open={deleting}
        onClosed={() => {
          setDeleting(false);
          // Browsers give the focus back to the button by themselves; a test environment may not.
          opener.current?.focus();
        }}
        view={view}
        type={type}
        expenses={expenses}
        onDelete={onDelete}
        onDismissed={onDeleteDismissed}
      />
    </>
  );
}

const countOf = (count: number, none: string, one: string, many: (inputs: { count: string }) => string) =>
  count === 0 ? none : count === 1 ? one : many({ count: String(count) });

/**
 * « Ajouter un type »: a name, required, and a hue starting one golden angle away from the types of the group, which the slider moves freely; created
 * online only, then the list opens on it.
 */
export function NewTagType({ view }: { readonly view: GroupView }): ReactNode {
  const [, navigate] = useLocation();
  const [hue, setHue] = useState(() => startHue(view.tagTypes));
  const creation = useCreateTagType(view, hue);
  const errorId = useId();
  const nameId = useId();
  return (
    <>
      <BackBar href={TAGS_LIST} label={m.group_tag_back()} title={m.tag_type_new()} />
      {view.edit.online ? null : <EditOffline />}
      <form
        className={styles.settings}
        onSubmit={(event) => {
          event.preventDefault();
          void creation.submit().then((created) => {
            if (created !== undefined) {
              navigate(typeAddress(created), { replace: true });
            }
          });
        }}
      >
        <div className={`${styles.field ?? ''} ${styles.typed ?? ''}`}>
          <label className={styles.fieldLabel} htmlFor={nameId}>
            {m.tag_type_name()}
          </label>
          <input
            id={nameId}
            className={styles.input}
            type="text"
            autoComplete="off"
            maxLength={MAX_TAG_NAME_LENGTH}
            // Opened by a touch of « Ajouter un type », to type at once.
            autoFocus
            // Kept as sent while it goes: the type created takes the name and the hue of the touch.
            disabled={creation.busy}
            aria-invalid={creation.error === undefined ? undefined : true}
            aria-describedby={creation.error === undefined ? undefined : errorId}
            value={creation.name}
            onChange={(event) => {
              creation.setName(event.target.value);
            }}
          />
        </div>
        {creation.error === undefined ? null : (
          <p id={errorId} className={emoji.error} role="alert">
            {creation.error}
          </p>
        )}
        <HuePicker hue={hue} others={view.tagTypes} disabled={creation.busy} onMove={setHue} />
        <Preview hue={hue} name={creation.name.trim() === '' ? m.tag_type_new() : creation.name.trim()} />
        <button className={layout.button} type="submit" disabled={creation.blocked} aria-busy={creation.busy}>
          {creation.busy ? m.edit_sending() : m.tag_type_create()}
        </button>
      </form>
    </>
  );
}

/**
 * The hue of a type, a native slider of 0 to 359 on the strong colors of the theme, the other types standing above the bar at their hue, by their
 * name in their colors (decision `docs/decisions/etiquettes.md`, point 17): a hue close to another stays allowed. `onRelease` comes once the thumb
 * is let go, or at each step of a key.
 */
function HuePicker({
  hue,
  others,
  disabled,
  onMove,
  onRelease,
}: {
  readonly hue: number;
  readonly others: readonly TagType[];
  readonly disabled: boolean;
  readonly onMove: (hue: number) => void;
  readonly onRelease?: (hue: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  // React's `onChange` follows every move; the native `change` comes once the thumb is let go. Its listener runs before React's, which may
  // still count a move for the same value: the release waits for it.
  useEffect(() => {
    const slider = input.current;
    if (slider === null || onRelease === undefined) {
      return;
    }
    const release = () => {
      const value = slider.valueAsNumber;
      queueMicrotask(() => {
        onRelease(value);
      });
    };
    slider.addEventListener('change', release);
    return () => {
      slider.removeEventListener('change', release);
    };
  }, [onRelease]);
  const rows = markRows(others);
  return (
    <div className={styles.block}>
      <span id={titleId} className={styles.blockTitle}>
        {m.tag_type_color()}
      </span>
      <div
        className={`${tagColors} ${styles.hue ?? ''}`}
        style={{ ...tagStyle(hue), '--rows': String(Math.max(1, ...rows.map((row) => row + 1))) } as CSSProperties}
      >
        <div className={styles.marks} aria-hidden="true">
          {others.map((other, index) => (
            <span
              key={other.id}
              className={`${tagColors} ${styles.mark ?? ''}`}
              style={{ ...tagStyle(other.hue), '--at': `${String((other.hue / 359) * 100)}%`, '--row': String(rows[index] ?? 0) } as CSSProperties}
            >
              {other.name}
            </span>
          ))}
        </div>
        <input
          ref={input}
          className={styles.slider}
          style={{ '--hues-light': hueGradient('light'), '--hues-dark': hueGradient('dark') } as CSSProperties}
          type="range"
          min={0}
          max={359}
          step={1}
          aria-labelledby={titleId}
          disabled={disabled}
          value={hue}
          onChange={(event) => {
            onMove(event.target.valueAsNumber);
          }}
        />
      </div>
    </div>
  );
}

/** A tag of the type in its three looks, chosen by the app, offered, chosen by me: what the slider's hue gives. Only shown, nothing to touch. */
function Preview({ hue, name }: { readonly hue: number; readonly name: string }) {
  return (
    <div className={styles.block}>
      <span className={styles.blockTitle}>{m.tag_type_preview()}</span>
      <div className={styles.preview} inert>
        <TagChip name={name} hue={hue} state="preselected" />
        <TagChip name={name} hue={hue} state="suggested" />
        <TagChip name={name} hue={hue} state="chosen" />
      </div>
    </div>
  );
}

/**
 * The question asked before deleting a type (decision `docs/decisions/etiquettes.md`, point 6): how many tags go and how many expenses lose them,
 * the tags by name, archived ones included, and, for the last type, that the entry loses its section of tags.
 */
function TypeDelete({
  dialog,
  open,
  onClosed,
  view,
  type,
  expenses,
  onDelete,
  onDismissed,
}: {
  readonly dialog: RefObject<HTMLDialogElement | null>;
  readonly open: boolean;
  readonly onClosed: () => void;
  readonly view: GroupView;
  readonly type: TagType;
  readonly expenses: number;
  readonly onDelete: () => Promise<TagResult>;
  readonly onDismissed: () => void;
}) {
  const tags = byName(view.tags.filter((tag) => tag.type === type.id));
  const from = expenses === 1 ? m.tag_type_delete_from_one() : m.tag_type_delete_from({ count: String(expenses) });
  const count = String(tags.length);
  const text =
    tags.length === 0
      ? m.tag_type_delete_empty()
      : expenses === 0
        ? tags.length === 1
          ? m.tag_type_delete_unused_one()
          : m.tag_type_delete_unused({ count })
        : tags.length === 1
          ? m.tag_type_delete_used_one({ from })
          : m.tag_type_delete_used({ count, from });
  return (
    <DeleteQuestion
      dialog={dialog}
      open={open}
      title={m.tag_type_delete_title({ name: type.name })}
      submit={m.tag_type_delete()}
      online={view.edit.online}
      onClosed={onClosed}
      onDelete={onDelete}
      onDismissed={onDismissed}
    >
      <p className={confirm.text}>{text}</p>
      {tags.length === 0 ? null : (
        <ul className={styles.tags}>
          {tags.map((tag) => (
            <li key={tag.id}>
              <TagLabel name={tag.name} hue={type.hue} />
            </li>
          ))}
        </ul>
      )}
      {view.tagTypes.length === 1 ? <p className={confirm.text}>{m.tag_type_delete_last()}</p> : null}
    </DeleteQuestion>
  );
}

/** A type no longer in the group: deleted from another phone, or unknown. */
function Deleted() {
  return (
    <>
      <BackBar href={TAGS_LIST} label={m.group_tag_back()} title={m.group_tags()} />
      <div className={emoji.deleted} role="status">
        <p className={emoji.deletedTitle}>{m.tag_type_deleted()}</p>
      </div>
      <Link className={layout.button} href={TAGS_LIST} replace>
        {m.group_tag_deleted_back()}
      </Link>
    </>
  );
}
