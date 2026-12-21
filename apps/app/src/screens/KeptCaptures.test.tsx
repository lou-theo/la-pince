import {
  type ApiError,
  captureVersionSchema,
  memberIdSchema,
  type Operation,
  operationIdSchema,
  readReceiptOrder,
  type ReceiptCaptureOcr,
  type ReceiptCaptureRead,
  receiptCaptureReadSchema,
  revisionIdSchema,
} from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { newExpense, readForm } from '../model/operationForm.ts';
import { type TicketAction, ticketReducer } from '../model/ticketImport.ts';
import { captureToKeep } from '../testing/capture.ts';
import { change, json } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, testGroup } from '../testing/group.ts';
import { cutNetwork, restoreNetwork } from '../testing/network.ts';
import { syntheticJpeg } from '../testing/photo.ts';

// An expense saved after an import of two captures, as « Modifier la dépense » opens it. Every restaurant, dish and amount is invented.

const row = (role: string, text: string, y: number, amount?: number) => ({
  role,
  box: { x0: 20, y0: y, x1: 700, y1: y + 30 },
  text,
  ...(amount === undefined ? {} : { amount, quantity: 1 }),
});
const top = receiptCaptureReadSchema.parse({
  status: 'read',
  platform: 'deliveroo',
  rows: [
    row('orderNumber', 'Commande n° 4821', 40),
    row('title', 'Le Comptoir Inventé', 100),
    row('dish', 'Burger maison', 200, 1390),
    row('dish', 'Poulet croustillant', 260, 1550),
  ],
});
const bottom = receiptCaptureReadSchema.parse({
  status: 'read',
  platform: 'deliveroo',
  rows: [
    row('orderNumber', 'Commande n° 4821', 40),
    row('dish', 'Tarte fine', 100, 450),
    row('fee', 'Frais de livraison', 160, 299),
    row('total', 'Total', 220, 3689),
  ],
});
const [first, second] = [captureVersionSchema.parse('a'.repeat(22)), captureVersionSchema.parse('b'.repeat(22))];

// The reader of the page, replaced: a capture added is told by its file name, read as one of the captures above, merged with those kept by the core.
const added: Record<string, ReceiptCaptureRead | undefined> = {
  'bas.png': bottom,
  'haut.png': top,
};
const reader = vi.hoisted(() => ({ offline: false }));
vi.mock('../ocr/ticketReader.ts', () => {
  const names: string[] = [];
  const ocrOf = (name: string): ReceiptCaptureOcr => {
    if (!names.includes(name)) {
      names.push(name);
    }
    const width = names.indexOf(name) + 1;
    return { width, height: 2000, page: { area: { x0: 0, y0: 0, x1: width, y1: 2000 }, lines: [] }, prices: null };
  };
  let reductions = 0;
  return {
    loadTicketReader: () =>
      Promise.resolve({
        readerKept: () => Promise.resolve(true),
        readCapture: (file: File) => Promise.resolve(reader.offline ? { ok: false, error: 'offline' } : { ok: true, ocr: ocrOf(file.name) }),
        readTicket: (captures: readonly ReceiptCaptureOcr[], _today: string, kept: readonly ReceiptCaptureRead[] = []) =>
          readReceiptOrder([
            ...kept,
            ...captures.map(
              (capture) =>
                added[names[capture.width - 1] ?? ''] ?? receiptCaptureReadSchema.parse({ status: 'unrecognized', platform: 'unknown', rows: [] }),
            ),
          ]),
        closeCaptureReader: () => Promise.resolve(),
        keepCapture: () => {
          reductions += 1;
          return Promise.resolve(captureToKeep(reductions));
        },
      }),
  };
});
const token = 'demo-token-of-the-kept-captures-tests-01';
const alice = memberIdSchema.parse('m1');
const members = [alice, memberIdSchema.parse('m2'), memberIdSchema.parse('m3')];

/** The expense as an import saved it: every line read given to all three, Alice paying. */
function delivery() {
  const opened: TicketAction[] = [
    { type: 'checkAll', members },
    { type: 'reading', reading: readReceiptOrder([top, bottom]), captures: [first, second], today: '2026-12-04' },
    { type: 'assignAll' },
  ];
  const state = opened.reduce(ticketReducer, newExpense({ id: operationIdSchema.parse('op-delivery'), me: alice, today: '2026-12-04' }));
  const read = readForm(state, { revisionId: revisionIdSchema.parse('rev-delivery'), author: alice });
  if (!read.ok) {
    throw new Error(JSON.stringify(read.errors));
  }
  const operation = read.value;
  return change({
    id: operation.id,
    date: operation.date,
    title: operation.title,
    entry: 'entry' in operation ? operation.entry : {},
    captures: [{ version: first }, { version: second }],
  });
}

type Answer = 'kept' | 'offline' | 'pictureOffline' | 'missing' | 'unreadable';

/** The captures as the service worker serves them, through the page's fetch: each one kept, offline (its reading cached or not), missing on the server, or unreadable. */
function serve(answers: Record<string, Answer>): void {
  const readings = new Map<string, ReceiptCaptureRead>([
    [first, top],
    [second, bottom],
  ]);
  vi.stubGlobal('fetch', (request: Request) => {
    const [, version = '', reading] = /\/captures\/([^/]+)(\/reading)?$/.exec(new URL(request.url).pathname) ?? [];
    const answer = answers[version];
    if (answer === undefined || answer === 'offline' || (answer === 'pictureOffline' && reading === undefined)) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    if (answer === 'missing') {
      return Promise.resolve(json({ error: 'capture_not_found' } satisfies ApiError, 404));
    }
    if (reading !== undefined) {
      return Promise.resolve(answer === 'unreadable' ? json({ rows: 'none' }) : json(readings.get(version)));
    }
    return Promise.resolve(new Response(syntheticJpeg(version === first ? 1 : 2, 720), { headers: { 'Content-Type': 'image/jpeg' } }));
  });
}

const open = (more: { photos?: boolean } = {}) =>
  openGroup(token, '/operations/op-delivery/modifier', {
    more: [delivery()],
    group: more.photos === false ? testGroup : { ...testGroup, photos: true },
  });
const viewer = () => screen.getByRole('dialog', { name: /^Capture \d sur \d$/ });
const band = () => screen.findByRole('region', { name: '2 captures de la commande' });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the captures kept with an expense, in « Modifier la dépense »', () => {
  it('shows them in a band, opens the viewer on the one touched, and its line on the sheet of its separate amount', async () => {
    serve({ [first]: 'kept', [second]: 'kept' });
    const { user } = await open();
    expect(within(await band()).getByText('gardées avec la dépense')).toBeDefined();
    await waitFor(() => {
      expect(screen.getAllByRole('img', { name: /^Capture \d$/ })).toHaveLength(2);
    });
    // The split stays the one of an expense: its card and both buttons.
    expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 2 sur 2');
    const slide = within(viewer()).getByRole('region', { name: 'Capture 2' });
    expect(within(slide).getByText('Tarte fine')).toBeDefined();
    await user.click(within(slide).getByRole('button', { name: /Tarte fine/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Montant à part' });
    expect(within(sheet).getByText('Lu sur la capture 2')).toBeDefined();
  });

  it('keeps its band on the split, with no word of what saving will keep: the captures are kept already', async () => {
    serve({ [first]: 'kept', [second]: 'kept' });
    const { user } = await open();
    await band();
    await waitFor(() => {
      expect(screen.getAllByRole('img', { name: /^Capture \d$/ })).toHaveLength(2);
    });
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    expect(await screen.findByRole('button', { name: 'Voir la capture 2' })).toBeDefined();
    expect(screen.queryByText(/sera gardée|seront gardées/)).toBeNull();
  });

  it('takes a capture out: the lines read on it alone leave, their amount to the rest, and the version saved no longer cites it', async () => {
    serve({ [first]: 'kept', [second]: 'kept' });
    const { user, posted } = await open();
    await band();
    await waitFor(() => {
      expect(screen.getAllByRole('img', { name: /^Capture \d$/ })).toHaveLength(2);
    });
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    await user.click(within(viewer()).getByRole('button', { name: 'Retirer la capture 2' }));
    const removal = screen.getByRole('dialog', { name: 'Retirer la capture 2 ?' });
    expect(within(removal).getByText('Tarte fine')).toBeDefined();
    expect(within(removal).getByText('Frais de livraison')).toBeDefined();
    expect(within(removal).getByText('Leur montant (7,49 €) va au reste.')).toBeDefined();
    await user.click(within(removal).getByRole('button', { name: 'Retirer la capture' }));
    expect(await within(viewer()).findByText('Capture 1 sur 1')).toBeDefined();
    await user.click(within(viewer()).getByRole('button', { name: 'Fermer' }));
    expect(screen.getByRole('region', { name: '1 capture de la commande' })).toBeDefined();
    // Taking a capture out is a change: leaving asks first.
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(await screen.findByText('Abandonner cette saisie ?')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Continuer la saisie' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    const [saved] = posted;
    expect(saved).toMatchObject({ captures: [{ version: first }], title: 'Le Comptoir Inventé' });
    const entry = saved !== undefined && 'entry' in saved ? saved.entry : undefined;
    expect(entry?.version === 2 ? entry.items?.map((item) => item.label) : undefined).toStrictEqual(['Burger maison', 'Poulet croustillant']);
  });

  it('says a capture not on this phone offline, keeps its list when its reading is there, and shows it once back online', async () => {
    serve({ [first]: 'kept', [second]: 'pictureOffline' });
    const { user } = await open();
    expect(within(await band()).getByText('1 visible une fois en ligne')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    const offline = within(within(viewer()).getByRole('region', { name: 'Capture 2' }));
    expect(offline.getByText('Visible une fois en ligne')).toBeDefined();
    // Its list is kept when its reading is on the phone.
    expect(offline.getByText('Lu sur la capture 2')).toBeDefined();
    await user.click(within(viewer()).getByRole('button', { name: 'Fermer' }));
    cutNetwork();
    serve({ [first]: 'kept', [second]: 'kept' });
    restoreNetwork();
    await waitFor(() => {
      expect(within(screen.getByRole('region', { name: '2 captures de la commande' })).queryByText('1 visible une fois en ligne')).toBeNull();
    });
    expect(within(screen.getByRole('region', { name: '2 captures de la commande' })).getByRole('img', { name: 'Capture 2' })).toBeDefined();
  });

  it('takes out no capture while one may still bring its reading: what leaves with it is not known yet', async () => {
    serve({ [first]: 'kept', [second]: 'offline' });
    const { user } = await open();
    expect(within(await band()).getByText('1 visible une fois en ligne')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 1' }));
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 1 sur 2');
    expect(within(viewer()).queryByRole('button', { name: /^Retirer la capture/ })).toBeNull();
  });

  it('says a capture missing for good, and offers to take it out', async () => {
    serve({ [first]: 'kept', [second]: 'missing' });
    // This phone found it missing twenty minutes ago.
    localStorage.setItem('la-pince:captures-missing', JSON.stringify({ [`op-delivery/${second}`]: Date.now() - 20 * 60_000 }));
    const { user } = await open();
    expect(within(await band()).getByText('1 perdue, à retirer')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    const slide = within(viewer()).getByRole('region', { name: 'Capture 2' });
    expect(within(slide).getByText('Capture introuvable')).toBeDefined();
    expect(within(slide).getByText('Elle ne reviendra pas : retire-la de la dépense.')).toBeDefined();
    // Neither its reading nor a picture on this phone: no legend of the frames, no list.
    expect(within(slide).queryByText('Lu sur la capture 2')).toBeNull();
    expect(within(slide).queryByText('Plat')).toBeNull();
    await user.click(within(slide).getByRole('button', { name: 'Retirer la capture' }));
    // Its reading lost with it, no line read on it alone: nothing leaves.
    expect(
      within(screen.getByRole('dialog', { name: 'Retirer la capture 2 ?' })).getByText('Aucune ligne lue ne vient de cette seule capture.'),
    ).toBeDefined();
  });

  it('says a capture missing since a moment ago may still come, and one unreadable lost', async () => {
    serve({ [first]: 'unreadable', [second]: 'missing' });
    const { user } = await open();
    expect(within(await band()).getByText("1 attendue d'ici quelques minutes")).toBeDefined();
    // Its removal held back by the one that may still come.
    expect(within(await band()).getByText('1 perdue')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 1' }));
    expect(within(within(viewer()).getByRole('region', { name: 'Capture 1' })).getByText('Capture illisible')).toBeDefined();
    const slide = within(viewer()).getByRole('region', { name: 'Capture 2' });
    expect(within(slide).getByText('Capture introuvable')).toBeDefined();
    expect(within(slide).getByText("Envoyée il y a peu, elle sera visible d'ici quelques minutes.")).toBeDefined();
    expect(within(slide).queryByRole('button', { name: 'Retirer la capture' })).toBeNull();
    expect(localStorage.getItem('la-pince:captures-missing')).toContain(`op-delivery/${second}`);
  });

  it('says a capture lost without « à retirer » while another holds its removal back', async () => {
    serve({ [first]: 'offline', [second]: 'missing' });
    localStorage.setItem('la-pince:captures-missing', JSON.stringify({ [`op-delivery/${second}`]: Date.now() - 20 * 60_000 }));
    const { user } = await open();
    expect(within(await band()).getByText('1 perdue')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    const slide = within(viewer()).getByRole('region', { name: 'Capture 2' });
    expect(within(slide).getByText('Capture introuvable')).toBeDefined();
    expect(within(slide).queryByRole('button', { name: 'Retirer la capture' })).toBeNull();
  });

  it('asks again a capture missing for a while, shown once the server has it', async () => {
    serve({ [first]: 'kept', [second]: 'missing' });
    // Found missing nearly ten minutes ago: asked again in a moment, the last time before it would be lost.
    localStorage.setItem('la-pince:captures-missing', JSON.stringify({ [`op-delivery/${second}`]: Date.now() - 10 * 60_000 + 500 }));
    await open();
    expect(within(await band()).getByText("1 attendue d'ici quelques minutes")).toBeDefined();
    serve({ [first]: 'kept', [second]: 'kept' });
    await waitFor(
      () => {
        expect(within(screen.getByRole('region', { name: '2 captures de la commande' })).getByRole('img', { name: 'Capture 2' })).toBeDefined();
      },
      { timeout: 3000 },
    );
    expect(localStorage.getItem('la-pince:captures-missing')).not.toContain(`op-delivery/${second}`);
  });

  it('shows no band on an instance that keeps no captures, the expense saved again with them', async () => {
    serve({});
    const { user, posted } = await open({ photos: false });
    expect(screen.queryByRole('region', { name: /captures? de la commande/ })).toBeNull();
    await user.clear(screen.getByLabelText('Quoi'));
    await user.type(screen.getByLabelText('Quoi'), 'Livraison');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toMatchObject([{ title: 'Livraison', captures: [{ version: first }, { version: second }] }]);
    });
  });
});

/** The expense as an import of the top capture alone saved it: both dishes given to all three, the amount typed, the total being on the bottom one. */
function deliveryOnTop() {
  const opened: TicketAction[] = [
    { type: 'checkAll', members },
    { type: 'reading', reading: readReceiptOrder([top]), captures: [first], today: '2026-12-04' },
    { type: 'assignAll' },
    { type: 'amount', value: '36,89' },
  ];
  const state = opened.reduce(ticketReducer, newExpense({ id: operationIdSchema.parse('op-delivery'), me: alice, today: '2026-12-04' }));
  const read = readForm(state, { revisionId: revisionIdSchema.parse('rev-delivery'), author: alice });
  if (!read.ok) {
    throw new Error(JSON.stringify(read.errors));
  }
  const operation = read.value;
  return change({
    id: operation.id,
    date: operation.date,
    title: operation.title,
    entry: 'entry' in operation ? operation.entry : {},
    captures: [{ version: first }],
  });
}

const gallery = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]');
  if (input === null) {
    throw new Error('no gallery');
  }
  return input;
};
const picture = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
const citedBy = (operation: Operation | undefined) => (operation !== undefined && 'entry' in operation ? operation.captures : undefined);
const itemsOf = (operation: unknown) =>
  typeof operation === 'object' && operation !== null && 'entry' in operation
    ? (operation as { entry: { items?: { label: string; members: string[] }[] } }).entry.items
    : undefined;

describe('a capture added to an expense saved with its captures', () => {
  afterEach(() => {
    reader.offline = false;
  });

  it('is read on the split with those kept: its new lines only, the dish it brings to assign, and the version cites it after them', async () => {
    serve({ [first]: 'kept' });
    const { user, posted } = await openGroup(token, '/operations/op-delivery/modifier', {
      more: [deliveryOnTop()],
      group: { ...testGroup, photos: true },
    });
    const kept = await screen.findByRole('region', { name: '1 capture de la commande' });
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.upload(gallery(), picture('bas.png'));
    // Read on the split's step: both captures, the total now checked against the amount typed.
    const split = await screen.findByRole('region', { name: '2 captures · total contrôlé' });
    expect(within(split).getByText('Capture 2 ajoutée : 2 lignes nouvelles.')).toBeDefined();
    expect(within(split).getByText('2 captures seront gardées, visibles par tout le groupe.')).toBeDefined();
    expect(screen.getByText('1 plat à attribuer')).toBeDefined();
    // Neither cross nor bin on the capture kept while the one added waits to be saved.
    await user.click(within(split).getByRole('button', { name: 'Voir la capture 1' }));
    expect(within(viewer()).queryByRole('button', { name: 'Retirer la capture 1' })).toBeNull();
    await user.click(within(viewer()).getByRole('button', { name: 'Fermer' }));
    await user.click(screen.getByRole('button', { name: /^Le partager à/ }));
    // Back on the expense's step, the captures added read: no import to go on without, the expense keeping its captures.
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    expect(await screen.findByText('2 captures lues')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Continuer sans le ticket' })).toBeNull();
    expect(screen.queryByRole('button', { name: "Annuler l'ajout" })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    const [saved] = posted;
    expect(citedBy(saved)?.map((capture) => capture.version)[0]).toBe(first);
    expect(citedBy(saved)).toHaveLength(2);
    expect(itemsOf(saved)?.map((item) => [item.label, item.members.length])).toStrictEqual([
      ['Burger maison', 3],
      ['Poulet croustillant', 3],
      ['Tarte fine', 3],
      ['Frais de livraison', 3],
    ]);
  });

  it('says a capture that brings nothing new, kept with nothing, the version citing those kept alone', async () => {
    serve({ [first]: 'kept' });
    const { user, posted } = await openGroup(token, '/operations/op-delivery/modifier', {
      more: [deliveryOnTop()],
      group: { ...testGroup, photos: true },
    });
    const kept = await screen.findByRole('region', { name: '1 capture de la commande' });
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.upload(gallery(), picture('haut.png'));
    const split = await screen.findByRole('region', { name: /^2 captures · / });
    expect(within(split).getByText('Capture 2 : rien de nouveau, pas gardée.')).toBeDefined();
    expect(within(split).getByText('1 capture sera gardée, visible par tout le groupe.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(citedBy(posted[0])).toStrictEqual([{ version: first }]);
  });

  it("says the amount typed against the ticket's with « Prendre » alone, not the sums of the gap again", async () => {
    serve({ [first]: 'kept' });
    const { user } = await openGroup(token, '/operations/op-delivery/modifier', {
      more: [deliveryOnTop()],
      group: { ...testGroup, photos: true },
    });
    const kept = await screen.findByRole('region', { name: '1 capture de la commande' });
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.upload(gallery(), picture('bas.png'));
    await screen.findByRole('region', { name: '2 captures · total contrôlé' });
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    const amount = screen.getByLabelText<HTMLInputElement>('Montant');
    await user.clear(amount);
    await user.type(amount, '30');
    await user.click(screen.getByRole('button', { name: 'Modifier la répartition' }));
    const split = await screen.findByRole('region', { name: /^2 captures · 6,89\s€ de trop$/u });
    expect(within(split).getByText(/^Montant tapé 30,00\s€, le ticket dit 36,89\s€\./u)).toBeDefined();
    expect(within(split).queryByText(/les montants à part font/u)).toBeNull();
    await user.click(within(split).getByRole('button', { name: /^Prendre 36,89\s€$/u }));
    await screen.findByRole('region', { name: '2 captures · total contrôlé' });
  });

  it('takes a capture added and read out from the viewer: its lines leave, the amount typed stays, and nothing is left to save', async () => {
    serve({ [first]: 'kept' });
    const { user } = await openGroup(token, '/operations/op-delivery/modifier', {
      more: [deliveryOnTop()],
      group: { ...testGroup, photos: true },
    });
    const kept = await screen.findByRole('region', { name: '1 capture de la commande' });
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.upload(gallery(), picture('bas.png'));
    const split = await screen.findByRole('region', { name: '2 captures · total contrôlé' });
    await user.click(within(split).getByRole('button', { name: 'Voir la capture 2' }));
    await user.click(within(viewer()).getByRole('button', { name: 'Retirer la capture 2' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Retirer la capture 2 ?' })).getByRole('button', { name: 'Retirer la capture' }));
    await user.click(within(viewer()).getByRole('button', { name: 'Fermer' }));
    // Back to those kept alone: the dish and the fee it brought gone, the amount saved as it was, its rest as before.
    await screen.findByRole('region', { name: /^1 capture · il manque 7,49\s€$/u });
    expect(screen.queryByText('1 plat à attribuer')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Tarte fine/u })).toBeNull();
    // Nothing left to save: the form closes without asking, as one opened and left as it was.
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByText(/^Abandonner/u)).toBeNull();
    expect(screen.queryByLabelText('Quoi')).toBeNull();
  });

  it("takes the captures added out with « Annuler l'ajout » when the reader cannot read them offline", async () => {
    serve({ [first]: 'kept' });
    reader.offline = true;
    const { user, posted } = await openGroup(token, '/operations/op-delivery/modifier', {
      more: [deliveryOnTop()],
      group: { ...testGroup, photos: true },
    });
    const kept = await screen.findByRole('region', { name: '1 capture de la commande' });
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.upload(gallery(), picture('bas.png'));
    expect(await screen.findByText('1 capture en attente')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Continuer sans le ticket' })).toBeNull();
    await user.click(screen.getByRole('button', { name: "Annuler l'ajout" }));
    expect(await screen.findByRole('region', { name: /^1 capture · / })).toBeDefined();
    expect(screen.queryByText("Annuler l'ajout")).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(citedBy(posted[0])).toStrictEqual([{ version: first }]);
  });

  it('says a capture added that is not valid, kept with nothing, those kept staying as they were', async () => {
    serve({ [first]: 'kept' });
    const { user } = await openGroup(token, '/operations/op-delivery/modifier', {
      more: [deliveryOnTop()],
      group: { ...testGroup, photos: true },
    });
    const kept = await screen.findByRole('region', { name: '1 capture de la commande' });
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.upload(gallery(), picture('chat.png'));
    const split = await screen.findByRole('region', { name: /^1 capture · / });
    expect(within(split).getByText('1 capture non valide, pas gardée.')).toBeDefined();
  });

  it('refuses to add while a capture kept may still come', async () => {
    serve({ [first]: 'kept', [second]: 'offline' });
    await open();
    const kept = await band();
    expect(within(kept).getByText('1 visible une fois en ligne')).toBeDefined();
    expect(within(kept).getByText('Ajout possible une fois toutes les captures visibles')).toBeDefined();
    expect(within(kept).queryByRole('button', { name: 'Ajouter une capture' })).toBeNull();
  });

  it('offers to take out a capture lost for good before adding one, then reads the new one with those left', async () => {
    serve({ [first]: 'kept', [second]: 'missing' });
    localStorage.setItem('la-pince:captures-missing', JSON.stringify({ [`op-delivery/${second}`]: Date.now() - 20 * 60_000 }));
    const { user, posted } = await open();
    const kept = await band();
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    expect(screen.getByText('Retirer la capture 2 ?')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Retirer et ajouter' }));
    await user.upload(gallery(), picture('bas.png'));
    const split = await screen.findByRole('region', { name: '2 captures · total contrôlé' });
    expect(within(split).getByText('2 captures seront gardées, visibles par tout le groupe.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    const [saved] = posted;
    expect(citedBy(saved)?.[0]).toStrictEqual({ version: first });
    expect(citedBy(saved)?.map((capture) => capture.version)).not.toContain(second);
    expect(citedBy(saved)).toHaveLength(2);
  });

  it('adds without taking out the capture lost, when asked', async () => {
    serve({ [first]: 'kept', [second]: 'missing' });
    localStorage.setItem('la-pince:captures-missing', JSON.stringify({ [`op-delivery/${second}`]: Date.now() - 20 * 60_000 }));
    const { user } = await open();
    const kept = await band();
    await within(kept).findByRole('img', { name: 'Capture 1' });
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter sans la retirer' }));
    await user.upload(gallery(), picture('haut.png'));
    expect(await screen.findByRole('region', { name: /^3 captures · / })).toBeDefined();
  });

  it('adds nothing when the question about the capture lost is cancelled', async () => {
    serve({ [first]: 'kept', [second]: 'missing' });
    localStorage.setItem('la-pince:captures-missing', JSON.stringify({ [`op-delivery/${second}`]: Date.now() - 20 * 60_000 }));
    const { user } = await open();
    const kept = await band();
    await within(kept).findByRole('img', { name: 'Capture 1' });
    const opened = vi.spyOn(gallery(), 'click');
    await user.click(within(kept).getByRole('button', { name: 'Ajouter une capture' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Retirer la capture 2 ?' })).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog', { name: 'Retirer la capture 2 ?' })).toBeNull();
    expect(opened).not.toHaveBeenCalled();
  });
});
