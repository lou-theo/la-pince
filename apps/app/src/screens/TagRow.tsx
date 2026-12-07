import type { Emoji, RevisionTags, TagSuggestion } from '@la-pince/core';
import { type ReactNode, useMemo, useState } from 'react';

import { m } from '../i18n/paraglide/messages.js';
import { resolvedEmoji } from '../model/emojiDisplay.ts';
import type { FormAction, FormState } from '../model/operationForm.ts';
import { savedTags, tagPlaceholder, type TagSlot, tagSlots, type TagSlotSources, tagSuggestions, touchSlot } from '../model/tagForm.ts';
import { TagChip } from './TagChip.tsx';
import styles from './TagRow.module.css';
import { TagSheet } from './TagSheet.tsx';
import type { GroupView } from './view.ts';

/** The tags of the form of an expense: what each type shows as it stands, and what saving writes. */
export interface TagForm {
  readonly view: GroupView;
  readonly sourcesOf: (state: FormState) => TagSlotSources;
  readonly saved: (state: FormState) => RevisionTags;
}

/**
 * The suggestion of the form (decision `docs/decisions/etiquettes.md`, points 8 to 10), read once per group: the expense being changed is not one it
 * learns from; `emojiOf` gives the emoji the form would save, `receipt` whether the expense is entered from a receipt.
 */
export function useTagForm({
  view,
  initial,
  editing,
  receipt,
  emojiOf,
}: {
  readonly view: GroupView;
  readonly initial: FormState;
  readonly editing: boolean;
  readonly receipt: boolean;
  readonly emojiOf: (state: FormState) => Emoji | undefined;
}): TagForm {
  const suggest = useMemo(
    () => tagSuggestions({ operations: view.operations, groupEmoji: view.groupEmoji, tagTypes: view.tagTypes, tags: view.tags }, initial.id),
    [view.operations, view.groupEmoji, view.tagTypes, view.tags, initial.id],
  );
  // As opened: the tags the expense held then are saved again even when the group does not know them.
  const [opened] = useState(initial.tags);
  const sourcesOf = (state: FormState): TagSlotSources => {
    const emoji = emojiOf(state);
    const suggestions: readonly TagSuggestion[] = suggest({
      title: state.title,
      date: state.date,
      emoji: emoji === undefined ? undefined : resolvedEmoji(emoji, view.groupEmoji),
      fromReceipt: receipt || state.captures !== undefined,
    });
    return { tagTypes: view.tagTypes, tags: view.tags, suggestions, editing };
  };
  return {
    view,
    sourcesOf,
    saved: (state) => savedTags(state.tags, opened, sourcesOf(state)),
  };
}

/**
 * The tags of an expense under « Payé par » and « Quand » (decision `docs/decisions/etiquettes.md`, point 11): at most one per type, on several lines
 * when needed, a touch choosing or taking out; without one, the types of the group, which open the sheet as « + » does. Nothing for a group
 * without a type.
 */
export function ExpenseTags({
  form,
  state,
  dispatch,
}: {
  readonly form: TagForm;
  readonly state: FormState;
  readonly dispatch: (action: FormAction) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const { tagTypes } = form.view;
  if (tagTypes.length === 0) {
    return null;
  }
  const sources = form.sourcesOf(state);
  const slots = tagSlots(state.tags, sources);
  const openSheet = () => {
    setOpen(true);
  };
  return (
    <div className={styles.row} role="group" aria-label={m.form_tags()}>
      <div className={styles.tags}>
        {slots.length === 0 ? (
          <button className={styles.placeholder} type="button" aria-haspopup="dialog" onClick={openSheet}>
            {tagPlaceholder(tagTypes)}
          </button>
        ) : (
          slots.map((slot: TagSlot) => (
            <TagChip
              key={slot.type.id}
              name={slot.tag.name}
              hue={slot.type.hue}
              state={slot.state}
              onClick={() => {
                dispatch({ type: 'tags', tags: touchSlot(state.tags, slot) });
              }}
            />
          ))
        )}
      </div>
      <button className={styles.add} type="button" aria-label={m.form_tags_add()} aria-haspopup="dialog" onClick={openSheet}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      {open ? (
        <TagSheet
          view={form.view}
          sources={sources}
          slots={slots}
          choices={state.tags}
          onChoices={(tags) => {
            dispatch({ type: 'tags', tags });
          }}
          onClosed={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
