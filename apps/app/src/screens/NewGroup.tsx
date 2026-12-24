import {
  drawGroupToken,
  MAX_GROUP_TITLE_LENGTH,
  MAX_MEMBER_NAME_LENGTH,
  type MemberId,
  memberIdSchema,
  type StandardEmoji,
  type SuggestionSources,
} from '@la-pince/core';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';

import { createGroupErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { summaryOf } from '../model/groupSummary.ts';
import { canAddPerson, type DraftPerson, type NewGroupDraft, newGroupOf } from '../model/newGroup.ts';
import { openGroupDb } from '../storage/groupDb.ts';
import { recordOpening } from '../storage/phoneGroups.ts';
import { useApiClient } from '../sync/context.ts';
import { holdUpdate, useHoldUpdate } from '../update/appUpdate.ts';
import arrival from './Arrival.module.css';
import { arrive } from './arrivals.ts';
import { EmojiGlyph, type EmojiView } from './EmojiGlyph.tsx';
import { EmojiSheet } from './EmojiPicker.tsx';
import { CloseIcon } from './FormFrame.tsx';
import { BackBar, Layout } from './Layout.tsx';
import styles from './NewGroup.module.css';
import { useEmojiCatalog } from './useEmojiCatalog.ts';
import { useMounted } from './useMounted.ts';
import { useOnline } from './useOnline.ts';

const drawMemberId = (): MemberId => memberIdSchema.parse(crypto.randomUUID());

// A group that does not exist yet has neither emoji of its own nor past expenses: the sheet offers those of Unicode alone.
const NO_GROUP: EmojiView = { groupEmoji: [], emojiImageOf: () => undefined, readAt: 0 };

/**
 * « Nouveau groupe » (`/nouveau-groupe`, decision `docs/decisions/plusieurs-groupes.md`, point j): the name of the group with its icon at its left,
 * my first name, and the first names of the others as lines, optional. The token of the link and every id are drawn once, as the screen opens or a
 * first name is typed, and sent again with each try, so that a try whose answer was lost finds the group it created. Online only (same decision,
 * point j): without network, the button stays grey and what was typed stays while the screen is open. Created, the group opens as me, with the
 * sheet « Invite les autres ».
 */
export function NewGroup(): ReactNode {
  const client = useApiClient();
  const [, navigate] = useLocation();
  const online = useOnline();
  const mounted = useMounted();
  const [token, setToken] = useState(drawGroupToken);
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState<StandardEmoji>();
  const [creator, setCreator] = useState(() => ({ id: drawMemberId(), name: '' }));
  const [others, setOthers] = useState<readonly DraftPerson[]>([]);
  const [typed, setTyped] = useState(() => ({ id: drawMemberId(), name: '' }));
  const [refused, setRefused] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const creatorId = useId();
  const withId = useId();
  const hintId = useId();
  const offlineId = useId();
  const typedField = useRef<HTMLInputElement>(null);
  useHoldUpdate(title !== '' || creator.name !== '' || others.length > 0 || typed.name !== '' || icon !== undefined);

  const draft: NewGroupDraft = { title, icon, creator, others, typed };
  const checked = newGroupOf(draft);
  const problem = checked.ok ? undefined : checked.problem;
  const message =
    refused ??
    (problem === 'name_taken'
      ? m.error_member_name_taken()
      : problem === 'too_many_members'
        ? m.error_too_many_members()
        : problem === 'invalid'
          ? m.error_edit_invalid()
          : error);
  const blocked = busy || !online || !checked.ok;

  const addTyped = () => {
    if (busy) {
      return;
    }
    const outcome = canAddPerson(draft);
    if (outcome === 'empty') {
      return;
    }
    if (outcome !== 'ok') {
      setRefused(outcome === 'name_taken' ? m.error_member_name_taken() : m.error_too_many_members());
      return;
    }
    setOthers([...others, { ...typed, name: typed.name.trim() }]);
    setTyped({ id: drawMemberId(), name: '' });
    typedField.current?.focus();
  };

  const create = async () => {
    if (blocked) {
      return;
    }
    setBusy(true);
    setError(undefined);
    // Held past this screen, whose own hold ends with what was typed, until « Invite les autres » is closed: a reload in between would lose it.
    const release = holdUpdate();
    let handedOver = false;
    try {
      let used = token;
      let result = await client.createGroup(used, checked.group);
      // Another group under this token: only a bug or a forged client does that, a new token is drawn once, without a word.
      if (!result.ok && result.error === 'token_in_use') {
        used = drawGroupToken();
        setToken(used);
        result = await client.createGroup(used, checked.group);
      }
      if (!result.ok) {
        if (mounted.current) {
          setBusy(false);
          setError(createGroupErrorMessage(result.error));
        }
        return;
      }
      // In the list even when the screen was left meanwhile: the group exists, and the phone holds its only link.
      recordOpening(used, summaryOf(result.value, [], creator.id), Date.now());
      // Kept by the phone as well: the group may open only after a reload, the screen left before the answer.
      await openGroupDb(used)
        .then((db) => db.saveCurrentMember(creator.id))
        .catch(() => undefined);
      if (mounted.current) {
        arrive(used, { member: creator.id, release });
        handedOver = true;
        // In place of this screen: going back from the group must not offer to create it again.
        navigate(`/g/${used}`, { replace: true });
      }
    } finally {
      if (!handedOver) {
        release();
      }
    }
  };

  return (
    <Layout screenBar>
      <BackBar href="/lien" label={m.new_group_back()} title={m.new_group_title()} />
      <form
        className={`${styles.form ?? ''} ${arrival.aboveOne ?? ''}`}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <div className={styles.field}>
          <label htmlFor={titleId}>{m.new_group_name()}</label>
          <div className={styles.row}>
            <IconButton icon={icon} onIcon={setIcon} disabled={busy} />
            <input
              id={titleId}
              className={styles.input}
              type="text"
              placeholder={m.new_group_name_placeholder()}
              value={title}
              maxLength={MAX_GROUP_TITLE_LENGTH}
              autoComplete="off"
              readOnly={busy}
              onChange={(event) => {
                setTitle(event.target.value);
                setError(undefined);
              }}
            />
          </div>
        </div>
        <div className={styles.field}>
          <label htmlFor={creatorId}>{m.new_group_you()}</label>
          <input
            id={creatorId}
            className={styles.input}
            type="text"
            placeholder={m.rename_name()}
            value={creator.name}
            maxLength={MAX_MEMBER_NAME_LENGTH}
            autoComplete="given-name"
            readOnly={busy}
            onChange={(event) => {
              setCreator({ ...creator, name: event.target.value });
              setRefused(undefined);
              setError(undefined);
            }}
          />
        </div>
        <div className={styles.field} role="group" aria-labelledby={withId}>
          <span id={withId}>{m.new_group_with()}</span>
          {others.length === 0 ? null : (
            <ul className={styles.others}>
              {others.map((person) => (
                <li key={person.id} className={styles.other}>
                  {person.name}
                  <button
                    className={styles.remove}
                    type="button"
                    aria-label={m.new_group_remove({ name: person.name })}
                    aria-disabled={busy}
                    onClick={() => {
                      if (busy) {
                        return;
                      }
                      setOthers(others.filter((kept) => kept.id !== person.id));
                      setRefused(undefined);
                    }}
                  >
                    <CloseIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.row}>
            <input
              ref={typedField}
              className={styles.input}
              type="text"
              aria-labelledby={withId}
              aria-describedby={hintId}
              placeholder={m.rename_name()}
              value={typed.name}
              maxLength={MAX_MEMBER_NAME_LENGTH}
              autoComplete="off"
              enterKeyHint="enter"
              readOnly={busy}
              onChange={(event) => {
                setTyped({ ...typed, name: event.target.value });
                setRefused(undefined);
                setError(undefined);
              }}
              onKeyDown={(event) => {
                // Enter adds the first name, as « + » does, rather than creating the group.
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addTyped();
                }
              }}
            />
            <button className={styles.add} type="button" aria-label={m.new_group_add()} aria-disabled={busy} onClick={addTyped}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </div>
          <p id={hintId}>{m.new_group_with_hint()}</p>
        </div>
        {message === undefined ? null : (
          <p className={styles.error} role="alert">
            {message}
          </p>
        )}
        {online ? null : (
          <p id={offlineId} className={styles.error} role="status">
            {m.new_group_offline()}
          </p>
        )}
        <div className={arrival.actions}>
          <button className={arrival.submit} type="submit" aria-disabled={blocked} aria-describedby={online ? undefined : offlineId}>
            {busy ? m.new_group_sending() : m.new_group_submit()}
          </button>
        </div>
      </form>
    </Layout>
  );
}

/** The icon of the group, at the left of its name: the sheet of emoji, Unicode's alone, a group not existing yet; a choice of none once chosen. */
function IconButton({
  icon,
  onIcon,
  disabled,
}: {
  readonly icon: StandardEmoji | undefined;
  readonly onIcon: (icon: StandardEmoji | undefined) => void;
  readonly disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const catalogLoad = useEmojiCatalog(open);
  const { catalog } = catalogLoad;
  const sources = useMemo((): SuggestionSources => ({ history: [], groupEmoji: [], catalog }), [catalog]);
  const choose = (chosen: StandardEmoji | undefined) => {
    onIcon(chosen);
    dialog.current?.close();
  };
  return (
    <>
      <button
        ref={opener}
        className={styles.icon}
        type="button"
        aria-label={m.group_icon()}
        aria-haspopup="dialog"
        aria-disabled={disabled}
        onClick={() => {
          if (disabled) {
            return;
          }
          setOpen(true);
          dialog.current?.showModal();
          if (catalogLoad.failed) {
            catalogLoad.retry();
          }
        }}
      >
        {icon === undefined ? <SmileyIcon /> : <EmojiGlyph emoji={icon} view={NO_GROUP} />}
      </button>
      <EmojiSheet
        dialog={dialog}
        open={open}
        onClosed={() => {
          setOpen(false);
          // Browsers give the focus back to the button by themselves; a test environment may not.
          opener.current?.focus();
        }}
        view={NO_GROUP}
        sources={sources}
        loadFailed={catalogLoad.failed}
        onRetry={catalogLoad.retry}
        selected={icon}
        onPick={(emoji) => {
          // Only Unicode's are offered: the group has no emoji of its own yet.
          if (typeof emoji === 'string') {
            choose(emoji);
          }
        }}
        {...(icon === undefined
          ? {}
          : {
              none: {
                label: m.group_icon_none(),
                onPick: () => {
                  choose(undefined);
                },
              },
            })}
      />
    </>
  );
}

function SmileyIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
      <path d="M9 9.5h.01M15 9.5h.01" />
    </svg>
  );
}
