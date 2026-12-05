import { type Emoji, type GroupEmoji, MAX_EMOJI_NAME_LENGTH } from '@la-pince/core';
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';

import { emojiErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { emojiKey } from '../model/emojiPicker.ts';
import { type EmojiUse, emojiUseOf, emojiUses, nameTakenBy } from '../model/groupEmoji.ts';
import type { EmojiError } from '../sync/client.ts';
import { holdUpdate, useHoldUpdate } from '../update/appUpdate.ts';
import { EditOffline } from './EditOffline.tsx';
import { EmojiGlyph } from './EmojiGlyph.tsx';
import styles from './GroupEmoji.module.css';
import { GroupEmojiDelete } from './GroupEmojiDelete.tsx';
import { OpaqueWarning, Previews } from './GroupEmojiImport.tsx';
import { KeywordTags } from './KeywordTags.tsx';
import layout from './Layout.module.css';
import { BackBar } from './Layout.tsx';
import me from './Me.module.css';
import { type ReducedEmoji, reduceEmoji } from './reduceEmoji.ts';
import type { ReduceError } from './reducePhoto.ts';
import { RenameField } from './RenameField.tsx';
import { useMounted } from './useMounted.ts';
import type { EmojiResult, GroupView } from './view.ts';

const LIST = '/moi/groupe/emoji';

const keyOf = (emoji: Emoji | null | undefined) => (emoji === null || emoji === undefined ? null : emojiKey(emoji));

/** How the emoji opened is used, as its head says it: « Pas encore utilisé », « Utilisé par 3 dépenses et comme icône du groupe ». */
function describeOpenUse({ expenses, icon }: EmojiUse): string {
  if (expenses === 0) {
    return icon ? m.emoji_use_icon() : m.emoji_use_none();
  }
  const counted = expenses === 1 ? m.emoji_use_one() : m.emoji_use_many({ count: String(expenses) });
  return icon ? m.emoji_use_and_icon({ use: counted }) : counted;
}

/**
 * An emoji of the group opened from its line (decision `docs/decisions/emoji.md`, points 10, 11 and 20): its image, its name renamed by the pencil,
 * how it is used, its keywords as tags, each change saved at once, its image at its real sizes, then « Remplacer l'image » and « Supprimer l'emoji ».
 * An emoji deleted, from this phone with another replacement than the one asked or from another one while it is open, says so and which emoji its
 * expenses now show; deleted from here as asked, the screen goes back to the list.
 */
export function GroupEmojiDetail({ view, id }: { readonly view: GroupView; readonly id: string }): ReactNode {
  const [, navigate] = useLocation();
  const emoji = view.groupEmoji.find((candidate) => candidate.id === id);
  // The replacement this phone asked while its deletion is sent: the group answered shows the emoji deleted before the screen leaves.
  const [asked, setAsked] = useState<{ readonly replacement: Emoji | null }>();
  const gone = emoji === undefined || emoji.deleted === true;
  // A deletion sent again after another phone deleted it first is a replay: the server keeps the replacement chosen first.
  const asAsked = gone && asked !== undefined && keyOf(emoji?.replacement) === keyOf(asked.replacement);
  useEffect(() => {
    if (asAsked) {
      navigate(LIST, { replace: true });
    }
  }, [asAsked, navigate]);
  if (gone) {
    return asAsked ? null : <Deleted view={view} emoji={emoji} />;
  }
  const remove = async (replacement: Emoji | null): Promise<EmojiResult> => {
    setAsked({ replacement });
    const result = await view.edit.deleteEmoji(emoji.id, replacement);
    // A deletion whose answer is lost may have been done: the group read again tells, and the screen leaves if it was done as asked.
    if (!result.ok && result.error !== 'network' && result.error !== 'unexpected') {
      setAsked(undefined);
    }
    return result;
  };
  return <OpenEmoji key={emoji.id} view={view} emoji={emoji} onDelete={remove} />;
}

function OpenEmoji({
  view,
  emoji,
  onDelete,
}: {
  readonly view: GroupView;
  readonly emoji: GroupEmoji;
  readonly onDelete: (replacement: Emoji | null) => Promise<EmojiResult>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const use = emojiUseOf(emojiUses(view.operations, view.groupEmoji, view.icon), emoji.id);
  return (
    <>
      <BackBar href={LIST} label={m.emoji_open_back()} title={emoji.name} />
      {view.edit.online ? null : <EditOffline />}
      <div className={styles.open}>
        <div className={styles.head}>
          <span className={styles.big}>
            <EmojiGlyph emoji={{ group: emoji.id }} view={view} />
          </span>
          <div className={styles.headText}>
            <RenameField
              value={emoji.name}
              maxLength={MAX_EMOJI_NAME_LENGTH}
              label={m.emoji_rename({ name: emoji.name })}
              field={m.emoji_import_name()}
              taken={(text) => {
                const holder = nameTakenBy(text, view.groupEmoji, emoji.id);
                return holder === undefined ? undefined : m.emoji_import_name_taken({ name: holder.name });
              }}
              online={view.edit.online}
              onSave={(name) => view.edit.updateEmoji(emoji.id, { name })}
              errorMessage={emojiErrorMessage}
            >
              <span className={styles.openName}>{emoji.name}</span>
            </RenameField>
            <span className={styles.use}>{describeOpenUse(use)}</span>
          </div>
        </div>
        <Keywords view={view} emoji={emoji} />
        <ImageSection
          view={view}
          emoji={emoji}
          opener={opener}
          onDelete={() => {
            setDeleting(true);
            dialog.current?.showModal();
          }}
        />
      </div>
      <GroupEmojiDelete
        dialog={dialog}
        open={deleting}
        onClosed={() => {
          setDeleting(false);
          // Browsers give the focus back to the button by themselves; a test environment may not.
          opener.current?.focus();
        }}
        view={view}
        emoji={emoji}
        use={use}
        onDelete={onDelete}
      />
    </>
  );
}

/**
 * The keywords as tags, each one added or taken away saved at once (decision `docs/decisions/emoji.md`, point 20). One change is sent at a time, the
 * whole list each time, a change made meanwhile sending the latest list in its turn; a failure puts back the keywords the group holds, and says why.
 */
function Keywords({ view, emoji }: { readonly view: GroupView; readonly emoji: GroupEmoji }) {
  const mounted = useMounted();
  const [draft, setDraft] = useState('');
  // The keywords as last changed here, shown until their answer; the group's otherwise.
  const [changed, setChanged] = useState<readonly string[]>();
  const [error, setError] = useState<EmojiError>();
  const sending = useRef(Promise.resolve());
  const latest = useRef(0);
  useHoldUpdate(draft.trim() !== '' || changed !== undefined);
  const shown = changed ?? emoji.keywords;
  const save = (keywords: readonly string[]) => {
    // `addKeyword` gives the same list back for a keyword already there.
    if (keywords === shown) {
      return;
    }
    setChanged(keywords);
    setError(undefined);
    latest.current += 1;
    const turn = latest.current;
    sending.current = sending.current.then(async () => {
      // A change waiting when the screen is left is dropped: sent later, it would undo the keywords saved by the screen opened again meanwhile.
      const current = () => turn === latest.current && mounted.current;
      if (!current()) {
        return;
      }
      const result = await view.edit.updateEmoji(emoji.id, { keywords: [...keywords] });
      if (!current()) {
        return;
      }
      setChanged(undefined);
      if (!result.ok) {
        setError(result.error);
      }
    });
  };
  return (
    <div className={styles.field}>
      <KeywordTags keywords={shown} onChange={save} draft={draft} onDraft={setDraft} disabled={!view.edit.online} busy={changed !== undefined} />
      {error === undefined ? null : (
        <p className={styles.error} role="alert">
          {m.emoji_keywords_failed({ reason: emojiErrorMessage(error) })}
        </p>
      )}
    </div>
  );
}

/** The image chosen to replace the emoji's, reduced at once, and the address of its preview. */
interface Chosen extends ReducedEmoji {
  readonly preview: string;
}

/**
 * The image at its real sizes and the commands under it; « Remplacer l'image » opens the phone's chooser, then shows the picture reduced, the
 * warning of a background, which never blocks, and « Remplacer »: the expenses keep the emoji, which shows its new image everywhere.
 */
function ImageSection({
  view,
  emoji,
  opener,
  onDelete,
}: {
  readonly view: GroupView;
  readonly emoji: GroupEmoji;
  readonly opener: RefObject<HTMLButtonElement | null>;
  readonly onDelete: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const mounted = useMounted();
  const [chosen, setChosen] = useState<Chosen>();
  const [reducing, setReducing] = useState(false);
  const [kept, setKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<EmojiError | ReduceError>();
  useHoldUpdate(reducing || chosen !== undefined);
  useEffect(
    () => () => {
      if (chosen !== undefined) {
        URL.revokeObjectURL(chosen.preview);
      }
    },
    [chosen],
  );
  const online = view.edit.online;
  const pick = () => {
    picker.current?.click();
  };
  const choose = async (file: File) => {
    setReducing(true);
    setError(undefined);
    const reduced = await reduceEmoji(file);
    if (!mounted.current) {
      return;
    }
    setReducing(false);
    if (!reduced.ok) {
      setError(reduced.error);
      return;
    }
    setKept(false);
    setChosen({ ...reduced, preview: URL.createObjectURL(reduced.image) });
  };
  const replace = async () => {
    // Another picture being reduced would replace the one sent once the answer is in.
    if (chosen === undefined || busy || reducing || !online) {
      return;
    }
    setBusy(true);
    setError(undefined);
    // Held until the answer, which may come once the screen is left.
    const release = holdUpdate();
    try {
      const result = await view.edit.replaceEmojiImage(emoji.id, chosen.image);
      if (!mounted.current) {
        return;
      }
      setBusy(false);
      if (result.ok) {
        setChosen(undefined);
      } else {
        setError(result.error);
      }
    } finally {
      release();
    }
  };
  const image = view.emojiImageOf(emoji);
  const message =
    error === undefined ? null : (
      <p className={styles.error} role="alert">
        {emojiErrorMessage(error)}
      </p>
    );
  return (
    <>
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Emptied, so that the same picture can be chosen again.
          event.target.value = '';
          if (file !== undefined) {
            void choose(file);
          }
        }}
      />
      {chosen === undefined ? (
        <>
          {image === undefined ? null : <Previews src={image} name={emoji.name} />}
          {message}
          {/* Busy while the picture is reduced: its end renders the screen again. */}
          <div className={`${me.card ?? ''} ${styles.actions ?? ''}`} aria-busy={reducing}>
            <button
              className={styles.action}
              type="button"
              aria-label={m.emoji_replace()}
              aria-describedby={hintId}
              disabled={!online || reducing}
              onClick={pick}
            >
              <ImageIcon />
              <span className={styles.actionText}>
                <span className={styles.actionTitle}>{reducing ? m.emoji_import_reducing() : m.emoji_replace()}</span>
                <span id={hintId} className={styles.actionHint}>
                  {m.emoji_replace_hint()}
                </span>
              </span>
            </button>
            <button
              ref={opener}
              className={`${styles.action ?? ''} ${styles.danger ?? ''}`}
              type="button"
              aria-haspopup="dialog"
              disabled={!online || reducing}
              onClick={onDelete}
            >
              <TrashIcon />
              <span className={styles.actionTitle}>{m.emoji_delete()}</span>
            </button>
          </div>
        </>
      ) : (
        <section className={styles.replacing} aria-label={m.emoji_replace()}>
          <div className={styles.picked} aria-busy={reducing}>
            <button className={styles.square} type="button" aria-label={m.emoji_import_change()} disabled={busy || reducing} onClick={pick}>
              <img src={chosen.preview} alt="" />
            </button>
            <div className={styles.pickedText}>
              <span className={styles.label}>{m.emoji_replace_new()}</span>
              <span>
                {reducing
                  ? m.emoji_import_reducing()
                  : chosen.reduced
                    ? m.emoji_import_reduced({ side: String(chosen.side) })
                    : m.emoji_import_kept({ side: String(chosen.side) })}
              </span>
            </div>
          </div>
          {chosen.opaque && !kept ? (
            <OpaqueWarning
              disabled={busy || reducing}
              onOther={pick}
              onKeep={() => {
                setKept(true);
              }}
            />
          ) : null}
          <Previews src={chosen.preview} name={emoji.name} />
          {message}
          <div className={layout.actions}>
            <button className={layout.button} type="button" aria-disabled={!online || busy || reducing} onClick={() => void replace()}>
              {busy ? m.edit_sending() : m.emoji_replace_submit()}
            </button>
            <button
              className={layout.link}
              type="button"
              disabled={busy || reducing}
              onClick={() => {
                setChosen(undefined);
                setError(undefined);
              }}
            >
              {m.emoji_cancel()}
            </button>
          </div>
        </section>
      )}
    </>
  );
}

/** An emoji no longer alive: deleted, from here or from another phone, or unknown to the group. Says which emoji its expenses now show. */
function Deleted({ view, emoji }: { readonly view: GroupView; readonly emoji: GroupEmoji | undefined }) {
  const replacement = emoji?.replacement;
  const replacedBy =
    replacement === undefined || typeof replacement === 'string' ? undefined : view.groupEmoji.find((e) => e.id === replacement.group);
  return (
    <>
      <BackBar href={LIST} label={m.emoji_open_back()} title={emoji?.name ?? m.emoji_group()} />
      <div className={styles.deleted} role="status">
        <p className={styles.deletedTitle}>{m.emoji_deleted()}</p>
        {emoji === undefined ? null : replacement === undefined ? (
          <p>{m.emoji_deleted_none()}</p>
        ) : (
          <p className={styles.replacedBy}>
            {m.emoji_deleted_replaced()}
            <span className={styles.replacedGlyph}>
              <EmojiGlyph emoji={replacement} view={view} />
            </span>
            {typeof replacement === 'string' ? <span className={layout.visuallyHidden}>{replacement}</span> : <span>{replacedBy?.name}</span>}
          </p>
        )}
      </div>
      <Link className={layout.button} href={LIST} replace>
        {m.emoji_deleted_back()}
      </Link>
    </>
  );
}

function ImageIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.75" />
      <path d="M20.5 16l-5-5-8.5 8.5" />
    </svg>
  );
}

export function TrashIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </svg>
  );
}
