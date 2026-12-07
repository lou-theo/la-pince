import { type TagId, tagIdSchema, type TagTypeId, tagTypeIdSchema } from '@la-pince/core';
import { useState } from 'react';

import { tagErrorMessage } from '../i18n/errors.ts';
import { m } from '../i18n/paraglide/messages.js';
import { cleanTagName, nameTakenBy } from '../model/tags.ts';
import { typeNameTakenBy } from '../model/tagTypes.ts';
import { useHoldUpdate } from '../update/appUpdate.ts';
import { useMounted } from './useMounted.ts';
import type { GroupView, TagResult } from './view.ts';

/** Something of the group being created by its name: what is typed, why it cannot go, and the send. */
export interface Creation<I extends string> {
  readonly name: string;
  readonly setName: (typed: string) => void;
  /** The name taken by another one, or why the server refused the last try; what was typed stays to try again. */
  readonly error: string | undefined;
  readonly busy: boolean;
  /** Nothing to send: no network, an empty or taken name, or a try on its way. */
  readonly blocked: boolean;
  /** Sends it; gives its id once created, the field emptied for the next one, or `undefined` when it did not go. */
  readonly submit: () => Promise<I | undefined>;
}

/** A tag being created in a type, by its name alone. */
export type TagCreation = Creation<TagId>;

/**
 * Creates a tag or a type by its name (decision `docs/decisions/etiquettes.md`, point 18: online only). Each name tried keeps the id it was first
 * sent with, so that a request whose answer was lost finds what it created; another name gets a new id, since the server answers a known id as a
 * replay without changing the name. All are drawn anew once created. A name typed holds an update of the app, which would lose it.
 */
function useCreation<I extends string>(
  view: GroupView,
  draw: () => I,
  /** Who already has the name, said as a message, the one this id names aside; `undefined` for a free name. */
  takenBy: (name: string, id: I) => string | undefined,
  /** `retried` when the id went before: the server may have made it then, and answers it as a replay, keeping what it was made with. */
  send: (id: I, name: string, retried: boolean) => Promise<TagResult>,
): Creation<I> {
  const [fresh, setFresh] = useState(draw);
  const [tried, setTried] = useState<ReadonlyMap<string, I>>(() => new Map());
  const [typed, setTyped] = useState('');
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();
  useHoldUpdate(typed.trim() !== '');

  const cleaned = cleanTagName(typed);
  const id = tried.get(cleaned) ?? fresh;
  // What this field made by a try whose answer was lost does not block the try that finds it.
  const taken = takenBy(cleaned, id);
  const blocked = busy || !view.edit.online || cleaned === '' || taken !== undefined;

  return {
    name: typed,
    setName: (text) => {
      setTyped(text);
      setFailure(undefined);
    },
    error: taken ?? failure,
    busy,
    blocked,
    submit: async () => {
      if (blocked) {
        return undefined;
      }
      setBusy(true);
      setFailure(undefined);
      const result = await send(id, cleaned, id !== fresh);
      if (!mounted.current) {
        return undefined;
      }
      setBusy(false);
      if (!result.ok) {
        setFailure(tagErrorMessage(result.error));
        if (id === fresh) {
          setTried(new Map(tried).set(cleaned, id));
          setFresh(draw());
        }
        return undefined;
      }
      setTyped('');
      setTried(new Map());
      setFresh(draw());
      return id;
    },
  };
}

const drawTagId = (): TagId => tagIdSchema.parse(crypto.randomUUID());
const drawTypeId = () => tagTypeIdSchema.parse(crypto.randomUUID());

/** Creates tags of `type` by their name; a name another tag of the type has, archived ones included, is said before any send. */
export function useCreateTag(view: GroupView, type: TagTypeId): TagCreation {
  return useCreation(
    view,
    drawTagId,
    (name, id) => {
      const holder = nameTakenBy(view.tags, type, name, id);
      return holder === undefined ? undefined : (holder.archived ? m.group_tags_name_taken_archived : m.group_tags_name_taken)({ name: holder.name });
    },
    (id, name) => view.edit.createTag({ id, type, name }),
  );
}

/** Creates a type of tag by its name, with the hue the slider shows when it is sent. */
export function useCreateTagType(view: GroupView, hue: number): Creation<TagTypeId> {
  return useCreation(
    view,
    drawTypeId,
    (name, id) => {
      const holder = typeNameTakenBy(view.tagTypes, name, id);
      return holder === undefined ? undefined : m.tag_type_name_taken({ name: holder.name });
    },
    async (id, name, retried) => {
      const result = await view.edit.createTagType({ id, name, hue });
      // A try whose answer was lost may have made the type with the hue the slider had then.
      return result.ok && retried ? view.edit.updateTagType(id, { hue }) : result;
    },
  );
}
