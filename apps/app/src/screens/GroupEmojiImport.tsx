import { type GroupEmojiId, groupEmojiIdSchema, MAX_EMOJI_NAME_LENGTH, MAX_GROUP_EMOJI, newGroupEmojiSchema } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

import { emojiErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { aliveByName, nameTakenBy } from '../model/groupEmoji.ts';
import { addKeyword, EMOJI_KEYWORDS } from '../model/keywords.ts';
import type { EmojiError } from '../sync/client.ts';
import { holdUpdate, useHoldUpdate } from '../update/appUpdate.ts';
import { DiscardSheet } from './DiscardSheet.tsx';
import { EditOffline } from './EditOffline.tsx';
import { CloseIcon } from './FormFrame.tsx';
import styles from './GroupEmoji.module.css';
import { KeywordTags } from './KeywordTags.tsx';
import layout from './Layout.module.css';
import { ScreenBar } from './Layout.tsx';
import { CameraIcon } from './MemberPhoto.tsx';
import form from './OperationForm.module.css';
import { type ReducedEmoji, reduceEmoji } from './reduceEmoji.ts';
import type { ReduceError } from './reducePhoto.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView } from './view.ts';

const LIST = '/moi/groupe/emoji';

const drawId = (): GroupEmojiId => groupEmojiIdSchema.parse(crypto.randomUUID());

/** The image chosen, reduced at once, and the address of its preview. */
interface Chosen extends ReducedEmoji {
  readonly preview: string;
}

/**
 * The screen to import an emoji of the group (decision `docs/decisions/emoji.md`, points 10 to 12): an image, reduced on the phone, a name and
 * keywords, then « Ajouter ». A picture with a background is said, without blocking (point 20); a name another emoji alive has is
 * refused before sending. The id is drawn when the screen opens and sent again with each try, so that a request whose answer was lost finds the
 * emoji it created; another image chosen draws a new one, the replay of a first import answering its own image. Leaving with something chosen or
 * typed asks first (point 20), and a new version of the app waits meanwhile.
 */
export function GroupEmojiImport({ view }: { readonly view: GroupView }): ReactNode {
  const [, navigate] = useLocation();
  const formId = useId();
  const nameId = useId();
  const nameError = useId();
  const offlineId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const mounted = useMounted();
  const [id, setId] = useState(drawId);
  // Every id sent from this screen: an import under an id drawn before the image changed may still have reached the server.
  const [sentIds, setSentIds] = useState<readonly GroupEmojiId[]>([]);
  const [chosen, setChosen] = useState<Chosen>();
  const [reducing, setReducing] = useState(false);
  // « Garder quand même » folds the warning of a background away.
  const [kept, setKept] = useState(false);
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState<readonly string[]>([]);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<EmojiError | ReduceError>();
  const [closing, setClosing] = useState(false);

  // A picture still being reduced counts: leaving or reloading would lose it.
  const changed = reducing || chosen !== undefined || name.trim() !== '' || keywords.length > 0 || keywordDraft.trim() !== '';
  useHoldUpdate(changed);
  // An import whose answer was lost may have reached the server: the group read again then shows it, and the import is done.
  const landed = view.groupEmoji.some((emoji) => emoji.deleted !== true && sentIds.includes(emoji.id));
  useEffect(() => {
    if (landed && !busy) {
      navigate(LIST, { replace: true });
    }
  }, [landed, busy, navigate]);
  useEffect(
    () => () => {
      if (chosen !== undefined) {
        URL.revokeObjectURL(chosen.preview);
      }
    },
    [chosen],
  );

  const takenBy = nameTakenBy(name, view.groupEmoji, id);
  const full = useMemo(() => aliveByName(view.groupEmoji).length >= MAX_GROUP_EMOJI, [view.groupEmoji]);
  const fields = newGroupEmojiSchema.safeParse({ id, name, keywords: addKeyword(keywords, keywordDraft, EMOJI_KEYWORDS) });
  const blocked = busy || reducing || !view.edit.online || full || chosen === undefined || !fields.success || takenBy !== undefined;
  const nameMessage = takenBy === undefined ? undefined : m.emoji_import_name_taken({ name: takenBy.name });
  // A name refused by the server is said by the name once the group read again shows who has it.
  const message = full
    ? m.error_too_many_emoji()
    : error === undefined || (error === 'emoji_name_taken' && takenBy !== undefined)
      ? undefined
      : emojiErrorMessage(error);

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
    if (chosen !== undefined) {
      setId(drawId());
    }
    setKept(false);
    setChosen({ ...reduced, preview: URL.createObjectURL(reduced.image) });
  };
  const add = async () => {
    if (blocked) {
      return;
    }
    setKeywords(fields.data.keywords);
    setSentIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    setKeywordDraft('');
    setBusy(true);
    setError(undefined);
    // Held until the answer, which may come once the screen is left.
    const release = holdUpdate();
    try {
      const result = await view.edit.createEmoji(fields.data, chosen.image);
      if (!mounted.current) {
        return;
      }
      if (result.ok) {
        navigate(LIST, { replace: true });
        return;
      }
      setBusy(false);
      setError(result.error);
    } finally {
      release();
    }
  };
  const close = () => {
    if (changed) {
      setClosing(true);
    } else {
      navigate(LIST);
    }
  };
  const pick = () => {
    picker.current?.click();
  };

  return (
    <>
      <ScreenBar>
        <button className={layout.iconButton} type="button" aria-label={m.form_close()} disabled={busy} onClick={close}>
          <CloseIcon />
        </button>
        <h1 className={`${layout.name ?? ''} ${form.heading ?? ''}`}>{m.emoji_import_title()}</h1>
        <button
          className={form.save}
          type="submit"
          form={formId}
          aria-disabled={blocked}
          aria-describedby={view.edit.online ? undefined : offlineId}
          disabled={busy}
        >
          {busy ? m.edit_sending() : m.emoji_import_submit()}
        </button>
      </ScreenBar>
      {closing ? (
        <DiscardSheet
          onDiscard={() => {
            navigate(LIST);
          }}
          onKeep={() => {
            setClosing(false);
          }}
        />
      ) : null}
      {view.edit.online ? null : (
        <div id={offlineId}>
          <EditOffline />
        </div>
      )}
      <form
        id={formId}
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        {/* Busy while the picture is reduced: its end renders the screen again, which tests wait for before typing. */}
        <div className={styles.picked} role="group" aria-label={m.emoji_import_choose()} aria-busy={reducing}>
          <button
            className={styles.square}
            type="button"
            aria-label={chosen === undefined ? m.emoji_import_choose() : m.emoji_import_change()}
            disabled={busy || reducing}
            onClick={pick}
          >
            {chosen === undefined ? <CameraIcon /> : <img src={chosen.preview} alt="" />}
          </button>
          <div className={styles.pickedText}>
            {reducing ? (
              <span role="status">{m.emoji_import_reducing()}</span>
            ) : chosen === undefined ? (
              <span>{m.emoji_import_choose_hint()}</span>
            ) : (
              <span>
                {chosen.reduced ? m.emoji_import_reduced({ side: String(chosen.side) }) : m.emoji_import_kept({ side: String(chosen.side) })}
              </span>
            )}
            <button className={styles.textButton} type="button" disabled={busy || reducing} onClick={pick} aria-hidden="true" tabIndex={-1}>
              {chosen === undefined ? m.emoji_import_choose() : m.emoji_import_change()}
            </button>
          </div>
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
        </div>
        {chosen?.opaque === true && !kept ? (
          <OpaqueWarning
            disabled={busy || reducing}
            onOther={pick}
            onKeep={() => {
              setKept(true);
            }}
          />
        ) : null}
        {chosen === undefined ? null : <Previews src={chosen.preview} name={name} />}
        <div className={styles.field}>
          <label className={styles.label} htmlFor={nameId}>
            {m.emoji_import_name()}
          </label>
          <input
            id={nameId}
            className={styles.input}
            type="text"
            value={name}
            maxLength={MAX_EMOJI_NAME_LENGTH}
            autoComplete="off"
            disabled={busy}
            aria-invalid={nameMessage === undefined ? undefined : true}
            aria-describedby={nameMessage === undefined ? undefined : nameError}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
          {nameMessage === undefined ? null : (
            <p id={nameError} className={styles.error} role="alert">
              {nameMessage}
            </p>
          )}
        </div>
        <KeywordTags
          keywords={keywords}
          onChange={setKeywords}
          draft={keywordDraft}
          onDraft={setKeywordDraft}
          hint={m.emoji_keywords_hint()}
          limits={EMOJI_KEYWORDS}
          disabled={busy}
        />
        {message === undefined ? null : (
          <p className={styles.error} role="alert">
            {message}
          </p>
        )}
      </form>
    </>
  );
}

/** The warning of a picture with a background (decision `docs/decisions/emoji.md`, point 20), which never blocks; « Garder quand même » folds it. */
export function OpaqueWarning({
  disabled,
  onOther,
  onKeep,
}: {
  readonly disabled: boolean;
  readonly onOther: () => void;
  readonly onKeep: () => void;
}): ReactNode {
  return (
    <div className={styles.warning} role="alert">
      <p>
        <strong>{m.emoji_import_opaque_title()}</strong> {m.emoji_import_opaque_text()}
      </p>
      <div className={styles.warningActions}>
        <button className={styles.warningButton} type="button" disabled={disabled} onClick={onOther}>
          {m.emoji_import_other()}
        </button>
        <button className={`${styles.textButton ?? ''} ${styles.warningLink ?? ''}`} type="button" onClick={onKeep}>
          {m.emoji_import_keep()}
        </button>
      </div>
    </div>
  );
}

/** The image at its real sizes, in the light and the dark theme. */
export function Previews({ src, name }: { readonly src: string; readonly name: string }): ReactNode {
  return (
    <div className={styles.field}>
      <span className={styles.label}>{m.emoji_import_preview()}</span>
      <div className={styles.previews} aria-hidden="true">
        <Preview src={src} name={name} theme={m.emoji_import_light()} />
        <Preview src={src} name={name} theme={m.emoji_import_dark()} dark />
      </div>
    </div>
  );
}

/** The image as the app shows it, on a line of the list and in the picker, on the surface of a theme. */
function Preview({
  src,
  name,
  theme,
  dark = false,
}: {
  readonly src: string;
  readonly name: string;
  readonly theme: string;
  readonly dark?: boolean;
}) {
  return (
    <div className={dark ? `${styles.preview ?? ''} ${styles.dark ?? ''}` : styles.preview}>
      <img src={src} alt="" />
      <span className={styles.previewText}>
        <span className={styles.previewName}>{name.trim() === '' ? m.emoji_import_title() : name.trim()}</span>
        <span className={styles.previewTheme}>{theme}</span>
      </span>
      <img className={styles.small} src={src} alt="" />
    </div>
  );
}
