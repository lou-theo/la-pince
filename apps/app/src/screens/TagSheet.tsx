import type { TagId, TagTypeId } from '@la-pince/core';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { m } from '../i18n/paraglide/messages.js';
import { keptOrder, sheetOrder, type TagChoices, type TagSlot, type TagSlotSources, touchTag } from '../model/tagForm.ts';
import { tagUses } from '../model/tags.ts';
import sheet from './Me.module.css';
import form from './OperationForm.module.css';
import { TagChip, TagTypeName } from './TagChip.tsx';
import styles from './TagSheet.module.css';
import { useBackdropClose } from './useBackdropClose.ts';
import type { GroupView } from './view.ts';

interface TagSheetProps {
  readonly view: GroupView;
  readonly sources: TagSlotSources;
  /** What each type shows on the form. */
  readonly slots: readonly TagSlot[];
  readonly choices: TagChoices | undefined;
  readonly onChoices: (choices: TagChoices) => void;
  /** Called once the sheet has closed, whatever closed it. */
  readonly onClosed: () => void;
}

/**
 * The tags of the group to put on the expense, from « + » (decision `docs/decisions/etiquettes.md`, point 12): a section per type, one tag of each;
 * a touch applies at once, as on the form, another tag of a type taking the place of the one it shows. « OK », Escape or the backdrop close it.
 * Each section keeps the order it opened with, so that a touch never moves a tag under the finger. A native modal dialog opened as it mounts,
 * outside the form.
 */
export function TagSheet({ view, sources, slots, choices, onChoices, onClosed }: TagSheetProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const backdrop = useBackdropClose(dialog);
  const uses = tagUses(view.operations);
  const suggestionOf = (type: TagTypeId) => sources.suggestions.find((suggestion) => suggestion.type === type)?.tag;
  const orderOf = (type: TagTypeId) =>
    sheetOrder(
      type,
      sources.tags,
      slots.find((slot) => slot.type.id === type),
      suggestionOf(type),
      uses,
    );
  const [opened] = useState(() => new Map<TagTypeId, readonly TagId[]>(sources.tagTypes.map(({ id }) => [id, orderOf(id).map((tag) => tag.id)])));
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    dialog.current?.close();
  };
  return createPortal(
    <dialog ref={dialog} className={sheet.sheet} aria-labelledby={titleId} onClose={onClosed} {...backdrop}>
      <div className={sheet.sheetContent}>
        <span className={sheet.handle} aria-hidden="true" />
        <div className={sheet.sheetHead}>
          <h2 id={titleId} className={sheet.sheetTitle}>
            {m.form_tags()}
          </h2>
          <button className={form.sheetDone} type="button" onClick={close}>
            {m.form_payer_done()}
          </button>
        </div>
        {sources.tagTypes.map((type, index) => {
          const slot = slots.find((candidate) => candidate.type.id === type.id);
          const tags = keptOrder(opened.get(type.id) ?? [], orderOf(type.id), sources.tags);
          const headId = `${titleId}-${String(index)}`;
          return (
            <section key={type.id} className={styles.type} aria-labelledby={headId}>
              <h3 id={headId} className={styles.head}>
                <TagTypeName name={type.name} hue={type.hue} />
                <span className={styles.one}>{m.form_tags_one()}</span>
              </h3>
              {tags.length === 0 ? (
                <p className={styles.none}>{m.form_tags_none()}</p>
              ) : (
                <div className={styles.tags}>
                  {tags.map((tag) => (
                    <TagChip
                      key={tag.id}
                      name={tag.name}
                      hue={type.hue}
                      state={slot?.tag.id === tag.id ? slot.state : suggestionOf(type.id) === tag.id ? 'suggested' : 'plain'}
                      archived={tag.archived}
                      onClick={() => {
                        onChoices(touchTag(choices, slots, tag));
                      }}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </dialog>,
    document.body,
  );
}
