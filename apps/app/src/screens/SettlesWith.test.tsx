import { type GroupResponse, groupResponseSchema, type MemberUpdate, memberUpdateSchema } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { change, fakeServer } from '../testing/fake-server.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-settles-with-tests-0123';

/** Alice, Bruno, Chloé and Denis; `settlesWith` by member id. */
const groupOf = (settlesWith: Readonly<Record<string, string>> = {}): GroupResponse =>
  groupResponseSchema.parse({
    title: 'Week-end',
    members: ['Alice', 'Bruno', 'Chloé', 'Denis'].map((name, index) => {
      const id = `m${String(index + 1)}`;
      const referent = settlesWith[id];
      return referent === undefined ? { id, name } : { id, name, settlesWith: referent };
    }),
  });

/**
 * Opens the group as Bruno at a path, on a fake server holding Alice's expense (Bruno owes her 20,00 €, Chloé 15,00 €); records the changes of
 * members sent. `meanwhile` runs on the server before it answers the first change, as another phone would; `down` fails every change; `refused`
 * answers each change 409 without changing the group; `gate` holds each answer until it resolves.
 */
async function open(
  path: string,
  options: {
    group?: GroupResponse;
    meanwhile?: { readonly id: string; readonly settlesWith: string };
    down?: boolean;
    refused?: boolean;
    gate?: Promise<void>;
  } = {},
) {
  const server = fakeServer({
    token,
    group: options.group ?? groupOf(),
    changes: [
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
    ],
  });
  const sent: MemberUpdate[] = [];
  let meanwhile = options.meanwhile;
  const fetchFn: Fetch = async (url, init) => {
    if (init?.method === 'PATCH' && url.includes('/members/') && typeof init.body === 'string') {
      sent.push(memberUpdateSchema.parse(JSON.parse(init.body)));
      if (options.down === true) {
        throw new TypeError('Failed to fetch');
      }
      await options.gate;
      if (options.refused === true) {
        return Response.json({ error: 'settles_with_refused' }, { status: 409 });
      }
      if (meanwhile !== undefined) {
        const { id, ...update } = meanwhile;
        meanwhile = undefined;
        await server.fetch(url.replace(/[^/]+$/, id), { method: 'PATCH', headers: init.headers ?? {}, body: JSON.stringify(update) });
      }
    }
    return server.fetch(url, init);
  };
  await rememberMember(token, 'm2');
  renderApp(`/g/${token}${path}`, fetchFn);
  await screen.findByRole('heading', { level: 1 });
  return { user: userEvent.setup(), sent };
}

const section = () => screen.getByRole('region', { name: 'Règle avec' });
const sheet = () => screen.getByRole('dialog');
const cell = (name: string) => within(sheet()).getByRole('radio', { name });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('« Règle avec » on a sheet', () => {
  it('chooses who Chloé settles with in a grid with one choice, applied as it is touched, and tags her « invité »', async () => {
    const { user, sent } = await open('/membres/m3', { group: groupOf({ m4: 'm1' }) });
    expect(within(section()).getByText("Un invité peut ne régler qu'avec la personne qui l'a amené.")).toBeDefined();
    expect(screen.queryByText('invité')).toBeNull();
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));

    expect(within(sheet()).getByRole('heading', { name: 'Chloé règle avec' })).toBeDefined();
    const radios = within(sheet()).getByRole('radiogroup', { name: 'Chloé règle avec' });
    // « Le groupe » checked, who I am first, Chloé left out, Denis greyed: he settles with Alice.
    expect(
      within(radios)
        .getAllByRole('radio')
        .map((radio) => [radio.getAttribute('aria-label') ?? radio.textContent, radio.getAttribute('aria-checked')]),
    ).toStrictEqual([
      ['Le groupe', 'true'],
      ['Bruno (moi)', 'false'],
      ['Alice', 'false'],
      ['Denis, invité', 'false'],
    ]);
    expect(cell('Denis, invité').getAttribute('aria-disabled')).toBe('true');
    expect(within(cell('Denis, invité')).getByText('invité')).toBeDefined();
    expect(
      within(sheet()).getByText("Choisis qui l'a amené : Chloé ne remboursera que cette personne, qui règle ensuite avec le groupe."),
    ).toBeDefined();

    // A guest does nothing; « Le groupe », already chosen, closes the sheet without a request.
    await user.click(cell('Denis, invité'));
    expect(sent).toStrictEqual([]);
    await user.click(cell('Le groupe'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent).toStrictEqual([]);

    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Bruno (moi)'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent).toStrictEqual([{ settlesWith: 'm2' }]);
    expect(within(section()).getByRole('button', { name: 'Règle avec : Moi. Changer' })).toBeDefined();
    expect(screen.getByText('invité')).toBeDefined();

    // Back to the group.
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Moi. Changer' }));
    expect(cell('Bruno (moi)').getAttribute('aria-checked')).toBe('true');
    await user.click(cell('Le groupe'));
    await waitFor(() => {
      expect(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' })).toBeDefined();
    });
    expect(sent).toStrictEqual([{ settlesWith: 'm2' }, { settlesWith: null }]);
  });

  it('moves the focus by the arrows without choosing, and chooses by Enter', async () => {
    const { user, sent } = await open('/membres/m3');
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    cell('Le groupe').focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(document.activeElement).toBe(cell('Alice'));
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
    expect(document.activeElement).toBe(cell('Denis'));
    expect(sent).toStrictEqual([]);
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent).toStrictEqual([{ settlesWith: 'm4' }]);
    });
  });

  it('says on my sheet who settles with me, in place of the grid', async () => {
    await open('/moi', { group: groupOf({ m3: 'm2' }) });
    expect(within(section()).queryByRole('button')).toBeNull();
    expect(within(section()).getByText('Le groupe')).toBeDefined();
    expect(within(section()).getByText('Chloé règle avec moi')).toBeDefined();
  });

  it("says on another's sheet who settles with them, two together, and me alone by « Je »", async () => {
    await open('/membres/m1', { group: groupOf({ m3: 'm1', m4: 'm1' }) });
    expect(within(section()).getByText('Chloé et Denis règlent avec Alice')).toBeDefined();
  });

  it('says me last, « moi », among those who settle with a member, on a row of their own under « Le groupe »', async () => {
    await open('/membres/m1', { group: groupOf({ m2: 'm1', m4: 'm1' }) });
    const rows = [...section().querySelectorAll(':scope > div > div')].map((row) => row.textContent);
    expect(rows).toStrictEqual(['Le groupe', 'BDDenis et moi réglons avec Alice']);
  });

  it('says why a choice is refused in the first person when it is about me', async () => {
    const { user } = await open('/membres/m3', { meanwhile: { id: 'm2', settlesWith: 'm4' } });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Bruno (moi)'));
    expect((await within(sheet()).findByRole('alert')).textContent).toBe("Je règle déjà avec Denis. Choisis quelqu'un d'autre.");
  });

  it('says that I settle with the member already, when refused', async () => {
    const { user } = await open('/membres/m3', { meanwhile: { id: 'm2', settlesWith: 'm3' } });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Alice'));
    expect((await within(sheet()).findByRole('alert')).textContent).toBe('Je règle déjà avec Chloé : Chloé reste avec le groupe.');
  });

  it('says « Je règle avec Alice » on her sheet when I settle with her', async () => {
    await open('/membres/m1', { group: groupOf({ m2: 'm1' }) });
    expect(within(section()).getByText('Je règle avec Alice')).toBeDefined();
  });

  it('titles the grid of my sheet in the first person', async () => {
    const { user } = await open('/moi');
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    expect(within(sheet()).getByRole('heading', { name: 'Je règle avec' })).toBeDefined();
    expect(within(sheet()).getByText("Qui m'a amené : je ne rembourserai que cette personne, qui règle ensuite avec le groupe.")).toBeDefined();
  });

  it('refused because the one chosen became a guest meanwhile: reads the group again, says why, and greys them', async () => {
    const { user, sent } = await open('/membres/m3', { meanwhile: { id: 'm1', settlesWith: 'm4' } });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Alice'));
    expect((await within(sheet()).findByRole('alert')).textContent).toBe("Alice règle déjà avec Denis : choisis quelqu'un d'autre.");
    expect(cell('Alice, invité').getAttribute('aria-disabled')).toBe('true');
    expect(cell('Le groupe').getAttribute('aria-checked')).toBe('true');
    expect(sent).toStrictEqual([{ settlesWith: 'm1' }]);
  });

  it('refused because another member chose Chloé meanwhile: she stays with the group, her section fixed once the sheet is closed', async () => {
    const { user } = await open('/membres/m3', { meanwhile: { id: 'm4', settlesWith: 'm3' } });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Alice'));
    expect((await within(sheet()).findByRole('alert')).textContent).toBe('Denis règle déjà avec Chloé : Chloé reste avec le groupe.');
    expect(cell('Alice').getAttribute('aria-disabled')).toBe('true');
    await user.click(within(sheet()).getByRole('button', { name: 'Fermer' }));
    expect(within(section()).getByText('Denis règle avec Chloé')).toBeDefined();
  });

  it('says that others settle with me, on my sheet, when refused', async () => {
    const { user } = await open('/moi', { meanwhile: { id: 'm3', settlesWith: 'm2' } });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Alice'));
    expect((await within(sheet()).findByRole('alert')).textContent).toBe('Chloé règle déjà avec moi : je reste avec le groupe.');
  });

  it('keeps the sheet open with the reason of a failure', async () => {
    const { user } = await open('/membres/m3', { down: true });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Alice'));
    expect((await within(sheet()).findByRole('alert')).textContent).toBe('Le serveur ne répond pas : vérifie ta connexion, puis réessaie.');
    expect(cell('Le groupe').getAttribute('aria-checked')).toBe('true');
  });

  it("says the server's reason when the group read again no longer tells why the choice was refused", async () => {
    const { user } = await open('/membres/m3', { refused: true });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Alice'));
    expect((await within(sheet()).findByRole('alert')).textContent).toBe("Ce choix n'est plus possible : choisis quelqu'un d'autre.");
  });

  it('closed and opened again before the answer, waits for the choice on its way rather than taking the group as current', async () => {
    let answer: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { user, sent } = await open('/membres/m3', { gate });
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    await user.click(cell('Alice'));
    await user.click(within(sheet()).getByRole('button', { name: 'Fermer' }));
    await user.click(within(section()).getByRole('button', { name: 'Règle avec : Le groupe. Changer' }));
    expect(cell('Le groupe').getAttribute('aria-disabled')).toBe('true');
    await user.click(cell('Le groupe'));
    expect(screen.getByRole('dialog')).toBeDefined();
    answer();
    await waitFor(() => {
      expect(cell('Alice').getAttribute('aria-checked')).toBe('true');
    });
    expect(sent).toStrictEqual([{ settlesWith: 'm1' }]);
  });

  it('greys the choice offline', async () => {
    await open('/membres/m3');
    cutNetwork();
    expect(within(section()).getByRole<HTMLButtonElement>('button', { name: 'Règle avec : Le groupe. Changer' }).disabled).toBe(true);
  });
});
