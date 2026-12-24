import { MAX_MEMBER_NAME_LENGTH, type Member, type MemberId, memberIdSchema, memberNameKey } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { editErrorMessage, photoErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { holdUpdate, useHoldUpdate } from '../update/appUpdate.ts';
import arrival from './Arrival.module.css';
import { Avatar } from './Avatar.tsx';
import { EditOffline } from './EditOffline.tsx';
import styles from './JoinProfile.module.css';
import { BackBar, Layout } from './Layout.tsx';
import { CameraIcon, PhotoBadge, PhotoBand, usePhotoEdit } from './MemberPhoto.tsx';
import { reducePhoto } from './reducePhoto.ts';
import { Steps } from './Steps.tsx';
import { useMounted } from './useMounted.ts';
import { type GroupEdit, type GroupView, memberOf } from './view.ts';

/** The photo chosen on the screen, reduced at once, and the address of its preview. */
interface Chosen {
  readonly photo: Blob;
  readonly preview: string;
}

interface JoinGroupProps {
  readonly title: string;
  /** The points of the arrival in the group, this screen the second: none when « who I am » is asked again from my page. */
  readonly steps: number | undefined;
  readonly members: readonly Member[];
  readonly edit: Pick<GroupEdit, 'online' | 'photos' | 'addMember' | 'setPhoto'>;
  /** The member added: who I am from now on. */
  readonly onJoined: (id: MemberId) => void;
  /** Leaves for the group, once joined. */
  readonly onDone: () => void;
  /** Back to « Qui es-tu ? ». */
  readonly onBack: () => void;
}

/**
 * « Ajoute-toi au groupe », from « Je ne suis pas dans la liste » (decision `docs/decisions/plusieurs-groupes.md`, point l): a photo, optional, on an
 * instance that keeps them, a first name, and « Rejoindre le groupe », which adds the member and takes them as who I am. As in the sheet to add a
 * member, the id is drawn once, when the screen opens, and sent again with each try, so that a try whose answer was lost finds the member it made;
 * the photo goes once the member exists, and if it fails, the member stays added and the screen says so. Offline, the button is greyed and what was
 * typed stays.
 */
export function JoinGroup({ title, steps, members, edit, onJoined, onDone, onBack }: JoinGroupProps): ReactNode {
  const [id] = useState(() => memberIdSchema.parse(crypto.randomUUID()));
  const picker = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const [draft, setDraft] = useState('');
  const [chosen, setChosen] = useState<Chosen>();
  const [reducing, setReducing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Joined, the photo refused: the screen says so until « Continuer ».
  const [photoFailed, setPhotoFailed] = useState<string>();
  const mounted = useMounted();
  useHoldUpdate(draft.trim() !== '' || chosen !== undefined);
  useEffect(
    () =>
      chosen === undefined
        ? undefined
        : () => {
            URL.revokeObjectURL(chosen.preview);
          },
    [chosen],
  );

  const name = draft.trim();
  // The member of this screen, made by a try whose answer was lost, does not block the try that finds it.
  const holder = name === '' ? undefined : members.find((member) => member.id !== id && memberNameKey(member.name) === memberNameKey(name));
  const joined = photoFailed !== undefined;
  const blocked = busy || reducing || joined || !edit.online || name === '' || holder !== undefined;
  const message = holder === undefined ? error : m.join_taken({ name: holder.name });

  const join = async () => {
    if (blocked) {
      return;
    }
    setBusy(true);
    setError(undefined);
    // An answer for a screen left meanwhile changes nothing.
    const gone = () => !mounted.current;
    // Held until the photo is sent too.
    const release = holdUpdate();
    try {
      const result = await edit.addMember({ id, name });
      if (gone()) {
        return;
      }
      if (!result.ok) {
        setBusy(false);
        setError(editErrorMessage(result.error));
        return;
      }
      onJoined(id);
      const sent = chosen === undefined ? undefined : await edit.setPhoto(id, chosen.photo);
      if (gone()) {
        return;
      }
      if (sent?.ok === false) {
        setBusy(false);
        setPhotoFailed(m.join_photo_failed({ reason: photoErrorMessage(sent.error) }));
        return;
      }
      onDone();
    } finally {
      release();
    }
  };
  const choose = async (file: File) => {
    setReducing(true);
    setError(undefined);
    const reduced = await reducePhoto(file);
    if (!mounted.current) {
      return;
    }
    setReducing(false);
    if (reduced.ok) {
      setChosen({ photo: reduced.photo, preview: URL.createObjectURL(reduced.photo) });
    } else {
      setError(photoErrorMessage(reduced.error));
    }
  };

  return (
    <Layout screenBar>
      {/* Not while a try is on its way: leaving then would drop the photo, the member made without it nor taken as who I am. */}
      <BackBar
        onBack={() => {
          if (!busy) {
            onBack();
          }
        }}
        label={m.arrival_back()}
        title={title}
      />
      <form
        className={`${styles.form ?? ''} ${arrival.aboveOne ?? ''}`}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void join();
        }}
      >
        {steps === undefined ? null : <Steps step={2} count={steps} />}
        <h2 className={styles.title}>{m.join_title()}</h2>
        {edit.online ? null : <EditOffline />}
        {edit.photos ? (
          <div className={styles.photo}>
            <button
              className={styles.photoPick}
              type="button"
              aria-label={chosen === undefined ? m.add_member_photo() : m.add_member_photo_chosen()}
              disabled={busy || reducing || joined}
              onClick={() => {
                picker.current?.click();
              }}
            >
              {chosen === undefined ? <CameraIcon /> : <img src={chosen.preview} alt="" />}
            </button>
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
            {/* Shown only: the button's label already says it to a screen reader. */}
            <span className={styles.photoHint} aria-hidden="true">
              {m.join_photo()}
            </span>
          </div>
        ) : null}
        <div className={styles.field}>
          <label htmlFor={nameId}>{m.rename_name()}</label>
          <input
            id={nameId}
            className={styles.input}
            type="text"
            value={draft}
            maxLength={MAX_MEMBER_NAME_LENGTH}
            autoComplete="given-name"
            readOnly={busy || joined}
            aria-invalid={message === undefined ? undefined : true}
            onChange={(event) => {
              setDraft(event.target.value);
              setError(undefined);
            }}
          />
        </div>
        {message === undefined ? null : (
          <p className={styles.error} role="alert">
            {message}
          </p>
        )}
        {joined ? (
          <>
            <p className={styles.error} role="alert">
              {photoFailed}
            </p>
            <div className={arrival.actions}>
              <button className={arrival.submit} type="button" onClick={onDone}>
                {m.profile_continue()}
              </button>
            </div>
          </>
        ) : (
          <div className={arrival.actions}>
            <button className={arrival.submit} type="submit" aria-disabled={blocked}>
              {busy ? m.add_member_sending() : m.join_submit()}
            </button>
          </div>
        )}
      </form>
    </Layout>
  );
}

interface BlankProfileProps {
  /** The group as who I am, the member just chosen. */
  readonly view: GroupView;
  /** The points of the arrival, this screen the second. */
  readonly steps: number;
  readonly onDone: () => void;
  /** Back to « Qui es-tu ? ». */
  readonly onBack: () => void;
}

/**
 * « Salut <prénom> ! », once, at the arrival in a group, right after choosing a member whose profile is blank, on an instance that keeps photos
 * (decision `docs/decisions/plusieurs-groupes.md`, point l): the avatar with its camera badge, which sends a photo at once, and the first name to
 * correct. « Continuer » renames the member if the name changed, « Plus tard » leaves as it is; both open the group.
 */
export function BlankProfile({ view, steps, onDone, onBack }: BlankProfileProps): ReactNode {
  const member = memberOf(view, view.me);
  const photo = usePhotoEdit(view, view.me);
  const nameId = useId();
  // Compared to the name as prefilled, not as read since: a rename by another phone meanwhile is not undone by « Continuer ».
  const [prefilled] = useState(member.name);
  const [draft, setDraft] = useState(prefilled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mounted = useMounted();
  const name = draft.trim();
  const changed = name !== prefilled;
  useHoldUpdate(changed);
  const taken = changed && view.members.some((other) => other.id !== member.id && memberNameKey(other.name) === memberNameKey(name));
  // Nothing to send when the name stays: « Continuer » opens the group offline too.
  const blocked = busy || name === '' || taken || (changed && !view.edit.online);
  const message = taken ? m.error_member_name_taken() : error;

  const proceed = async () => {
    if (blocked) {
      return;
    }
    if (!changed) {
      onDone();
      return;
    }
    setBusy(true);
    setError(undefined);
    const result = await view.edit.updateMember(member.id, { name });
    if (!mounted.current) {
      return;
    }
    if (!result.ok) {
      setBusy(false);
      setError(editErrorMessage(result.error));
      return;
    }
    onDone();
  };

  return (
    <Layout screenBar>
      <BackBar onBack={onBack} label={m.arrival_back()} title={view.title} />
      <form
        className={`${styles.form ?? ''} ${arrival.aboveTwo ?? ''}`}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void proceed();
        }}
      >
        <Steps step={2} count={steps} />
        <div className={styles.hero}>
          <h2 className={styles.title}>{m.profile_hello({ name: member.name })}</h2>
          <p className={styles.explanation}>{m.profile_explanation()}</p>
        </div>
        {view.edit.online ? null : <EditOffline />}
        <div className={styles.photo}>
          <span className={styles.bigAvatar}>
            <Avatar member={member} view={view} />
            <PhotoBadge view={view} id={member.id} edit={photo} />
          </span>
        </div>
        <div className={styles.field}>
          <label htmlFor={nameId}>{m.rename_name()}</label>
          <input
            id={nameId}
            className={styles.input}
            type="text"
            value={draft}
            maxLength={MAX_MEMBER_NAME_LENGTH}
            autoComplete="given-name"
            readOnly={busy}
            aria-invalid={message === undefined ? undefined : true}
            onChange={(event) => {
              setDraft(event.target.value);
              setError(undefined);
            }}
          />
        </div>
        {message === undefined ? null : (
          <p className={styles.error} role="alert">
            {message}
          </p>
        )}
        <div className={arrival.twoActions} data-bottom-bar>
          <button className={arrival.submit} type="submit" aria-disabled={blocked}>
            {busy ? m.edit_sending() : m.profile_continue()}
          </button>
          <button className={styles.later} type="button" onClick={onDone}>
            {m.profile_later()}
          </button>
        </div>
      </form>
      <div className={styles.band}>
        <PhotoBand edit={photo} mine />
      </div>
    </Layout>
  );
}
