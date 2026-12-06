import {
  type Change,
  DEFAULT_TAG_TYPE,
  type GroupResponse,
  groupResponseSchema,
  type Operation,
  operationBatchSchema,
  type Tag,
  tagSchema,
  type TagType,
  tagTypeSchema,
} from '@la-pince/core';
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';

import type { Fetch } from '../sync/client.ts';
import { change, fakeServer } from './fake-server.ts';
import { rememberMember } from './groupDb.ts';
import { renderApp } from './render.tsx';

export const testGroup = groupResponseSchema.parse({
  title: 'Week-end',
  members: [
    { id: 'm1', name: 'Alice' },
    { id: 'm2', name: 'Bruno' },
    { id: 'm3', name: 'Chloé' },
  ],
});

/** A type of tag as the server gives it, a teal unless `hue` says otherwise. */
export function tagType(id: string, name: string, hue = 170): TagType {
  return tagTypeSchema.parse({ id, name, hue });
}

/** A tag as the server gives it, of the type `type`, without keywords and not archived unless `fields` says otherwise. */
export function tag(id: string, type: string, name: string, fields: { keywords?: readonly string[]; archived?: boolean } = {}): Tag {
  return tagSchema.parse({ id, type, name, keywords: fields.keywords ?? [], archived: fields.archived ?? false });
}

/**
 * `testGroup` with tags: « Catégorie » holding « Courses » (keyword « supermarché »), « Restaurant » and « Cinéma » archived, and the type « Lieu »
 * holding « Montagne »; tags in the order of their ids, as the server gives them.
 */
export const testTaggedGroup = groupResponseSchema.parse({
  ...testGroup,
  tagTypes: [DEFAULT_TAG_TYPE, tagType('place', 'Lieu')],
  tags: [
    tag('t-cinema', 'category', 'Cinéma', { archived: true }),
    tag('t-groceries', 'category', 'Courses', { keywords: ['supermarché'] }),
    tag('t-mountain', 'place', 'Montagne'),
    tag('t-restaurant', 'category', 'Restaurant'),
  ],
});

/**
 * Opens the group as Bruno on a fake server holding one expense of Alice (45,00 €: 10,00 on her, 20,00 on Bruno, 15,00 on Chloé), and records what
 * the app posts, batch by batch and one after the other; `down` makes the requests it picks fail, `hold` keeps the server's answer to a post until
 * it settles; `withoutShopping` leaves that expense out; `group` replaces the group served.
 */
export async function openAsBruno(
  token: string,
  path: string,
  options: {
    down?: (url: string, init?: RequestInit) => boolean;
    hold?: Promise<void>;
    more?: Change[];
    withoutShopping?: boolean;
    group?: GroupResponse;
  } = {},
): Promise<{ user: ReturnType<typeof userEvent.setup>; location: ReturnType<typeof renderApp>; batches: Operation[][]; posted: Operation[] }> {
  const changes: Change[] = [
    ...(options.withoutShopping === true
      ? []
      : [
          change({
            id: 'op-shopping',
            date: '2026-11-05',
            title: 'Courses',
            payer: 'm1',
            lines: [
              ['m1', 1_000],
              ['m2', 2_000],
              ['m3', 1_500],
            ],
          }),
        ]),
    ...(options.more ?? []),
  ];
  const server = fakeServer({ token, group: options.group ?? testGroup, changes });
  const batches: Operation[][] = [];
  const posted: Operation[] = [];
  const fetchFn: Fetch = (url, init) => {
    if (options.down?.(url, init) === true) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    if (url.endsWith('/operations') && init?.method === 'POST' && typeof init.body === 'string') {
      const { operations } = operationBatchSchema.parse(JSON.parse(init.body));
      batches.push(operations);
      posted.push(...operations);
      if (options.hold !== undefined) {
        return options.hold.then(() => server.fetch(url, init));
      }
    }
    return server.fetch(url, init);
  };
  await rememberMember(token, 'm2');
  const location = renderApp(`/g/${token}${path}`, fetchFn);
  // The band says who I am, or the title of the screen below a tab, of an operation opened, of its history, of one of its versions or of a form, or
  // the group's on a sheet.
  await screen.findAllByText(
    /^(Je suis Bruno|Nouvelle dépense|Modifier la dépense|Dépense|Remboursement|Historique|Version \d+ \/ \d+|Remboursements suggérés|Soldes|Week-end)$/,
  );
  return { user: userEvent.setup(), location, batches, posted };
}
