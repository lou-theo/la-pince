import { type TagId, tagIdSchema, type TagTypeId } from '@la-pince/core';
import { useState } from 'react';

import { tagErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { cleanTagName, nameTakenBy } from '../model/tags.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView } from './view.ts';

const drawId = (): TagId => tagIdSchema.parse(crypto.randomUUID());

/** A tag being created in a type, by its name alone: what is typed, why it cannot go, and the send. */
export interface TagCreation {
  readonly name: string;
  readonly setName: (typed: string) => void;
  /** The name taken by another tag of the type, or why the server refused the last try; what was typed stays to try again. */
  readonly error: string | undefined;
  readonly busy: boolean;
  /** Nothing to send: no network, an empty or taken name, or a try on its way. */
  readonly blocked: boolean;
  /** Sends the tag; gives its id once created, the field emptied for the next one, or `undefined` when it did not go. */
  readonly submit: () => Promise<TagId | undefined>;
}

/**
 * Creates tags of `type` by their name (decision `docs/decisions/etiquettes.md`, point 18: online only). Each name tried keeps the id it was first
 * sent with, so that a request whose answer was lost finds the tag it created; another name gets a new id, since the server answers a known id
 * as a replay without changing the name. All are drawn anew once a tag is created. A name typed holds an update of the app, which would lose it.
 */
export function useCreateTag(view: GroupView, type: TagTypeId): TagCreation {
  const [fresh, setFresh] = useState(drawId);
  const [tried, setTried] = useState<ReadonlyMap<string, TagId>>(() => new Map());
  const [typed, setTyped] = useState('');
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  useHoldUpdate(typed.trim() !== '');

  const cleaned = cleanTagName(typed);
  const id = tried.get(cleaned) ?? fresh;
  // The tag of this field, made by a try whose answer was lost, does not block the try that finds it.
  const taken = nameTakenBy(view.tags, type, cleaned, id);
  const blocked = busy || !view.edit.online || cleaned === '' || taken !== undefined;
  const error = taken === undefined ? failure : (taken.archived ? m.group_tags_name_taken_archived : m.group_tags_name_taken)({ name: taken.name });

  return {
    name: typed,
    setName: (text) => {
      setTyped(text);
      setFailure(undefined);
    },
    error,
    busy,
    blocked,
    submit: async () => {
      if (blocked) {
        return undefined;
      }
      setBusy(true);
      setFailure(undefined);
      const result = await view.edit.createTag({ id, type, name: cleaned });
      if (!mounted.current) {
        return undefined;
      }
      setBusy(false);
      if (!result.ok) {
        setFailure(tagErrorMessage(result.error));
        if (id === fresh) {
          setTried(new Map(tried).set(cleaned, id));
          setFresh(drawId());
        }
        return undefined;
      }
      setTyped('');
      setTried(new Map());
      setFresh(drawId());
      return id;
    },
  };
}
