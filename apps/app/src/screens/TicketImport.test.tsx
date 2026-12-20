import {
  centsSchema,
  groupResponseSchema,
  type ReceiptCaptureOcr,
  type ReceiptCaptureReading,
  type ReceiptCharge,
  type ReceiptDish,
  type ReceiptOrder,
  type ReceiptReading,
  type ReceiptReadingRow,
  type ReceiptRowRole,
} from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureToKeep } from '../testing/capture.ts';
import { change } from '../testing/fake-server.ts';
import { openAsBruno as openGroup, testGroup, testTaggedGroup } from '../testing/group.ts';
import { refuseOutbox } from '../testing/outbox.ts';

// The reader of the page, replaced: each capture is told by its file name, and the core's reading by the captures it is given. Every
// restaurant, dish and amount below is invented, those of the mock-ups of the import.
const reader = vi.hoisted(() => ({
  kept: true,
  /** Whether the reading of the captures fails to load, as from a server without it or offline before the phone kept it. */
  unloadable: false,
  /** File names whose reading waits until released; `reduce:` and a file name, its reduction at the saving. */
  held: new Map<string, () => void>(),
  failures: new Map<string, 'unreadable' | 'offline' | 'failed'>(),
  /** File names the browser cannot reduce into the capture kept. */
  unreduced: new Set<string>(),
  /** File names reduced, one entry per reduction. */
  reduced: [] as string[],
  closed: 0,
}));

/** Each capture's file name, as the width of what was read on it, so that the fake reading of the core tells them apart. */
const CAPTURES = ['paulette.png', 'comptoir.png', 'chat.png', 'promo.png', 'enorme.png', 'redite.png', 'haut.png', 'bas.png'] as const;
const ocrOf = (name: string): ReceiptCaptureOcr => {
  const width = CAPTURES.indexOf(name as (typeof CAPTURES)[number]) + 1;
  return { width, height: 2000, page: { area: { x0: 0, y0: 0, x1: width, y1: 2000 }, lines: [] }, prices: null };
};

const fakeReader = {
  readerKept: () => Promise.resolve(reader.kept),
  readCapture: async (file: File) => {
    await new Promise<void>((release) => {
      if (reader.held.has(file.name)) {
        reader.held.set(file.name, release);
      } else {
        release();
      }
    });
    const error = reader.failures.get(file.name);
    return error === undefined ? { ok: true, ocr: ocrOf(file.name) } : { ok: false, error };
  },
  readTicket: (captures: readonly ReceiptCaptureOcr[]) => readingOf(captures.map((capture) => CAPTURES[capture.width - 1])),
  closeCaptureReader: () => {
    reader.closed += 1;
    return Promise.resolve();
  },
  keepCapture: async (file: File) => {
    reader.reduced.push(file.name);
    // A seed per reduction: two captures of the same file name still give two JPEGs.
    const seed = reader.reduced.length;
    const held = `reduce:${file.name}`;
    await new Promise<void>((release) => {
      if (reader.held.has(held)) {
        reader.held.set(held, release);
      } else {
        release();
      }
    });
    return reader.unreduced.has(file.name) ? undefined : captureToKeep(seed);
  },
};
vi.mock('../ocr/ticketReader.ts', () => ({
  loadTicketReader: () => (reader.unloadable ? Promise.reject(new Error('not loaded')) : Promise.resolve(fakeReader)),
}));

// The first dish of the order, as read on its capture, for its sheet to cut it out.
const firstRow = { role: 'dish' as const, box: { x0: 0, y0: 600, x1: 1, y1: 660 }, text: 'Burger classique', alreadyRead: false };
const captureRead = (name: string | undefined): ReceiptCaptureReading => ({
  status: name === 'chat.png' ? 'unrecognized' : 'read',
  platform: 'deliveroo',
  rows: name === 'paulette.png' ? [firstRow] : [],
  // `redite.png` shows nothing the others do not.
  useless: name === 'chat.png' || name === 'redite.png',
});
const cents = (amount: number) => centsSchema.parse(amount);
const dish = (label: string, amount: number, row: number): ReceiptDish => ({
  label,
  quantity: 1,
  amounts: [cents(amount)],
  sources: [{ capture: 0, row }],
});
const charge = (label: string, amount: number, row: number): ReceiptCharge => ({ label, amount: cents(amount), sources: [{ capture: 0, row }] });
const paulette: ReceiptOrder = {
  platform: 'deliveroo',
  title: 'Chez Paulette Burgers',
  date: '2026-12-04',
  orderNumber: '4821',
  dishes: [
    { ...dish('Burger classique', 1390, 0), options: ['Cheddar', 'Sauce barbecue'] },
    { ...dish('Burger classique', 1390, 1), options: ['Bacon'] },
    dish('Menu poulet croustillant', 1550, 2),
    dish('Wrap végétarien', 1190, 3),
    dish('Frites patates douces', 450, 4),
  ],
  fees: [charge('Frais de service', 249, 6), charge('Frais de livraison', 299, 7)],
  discounts: [],
  subtotal: cents(5970),
  total: cents(6518),
  amount: cents(6518),
  check: { state: 'checked' },
};

// An order in two captures for the viewer: the head of the receipt, its dishes, one ordered twice, and the wrap at the bottom of the first,
// seen again at the top of the second, with the fries, a fee and the total.
const readRow = (role: ReceiptRowRole, text: string, y: number, more: Partial<ReceiptReadingRow> = {}): ReceiptReadingRow => ({
  role,
  box: { x0: 0, y0: y, x1: 1, y1: y + 60 },
  text,
  alreadyRead: false,
  ...more,
});
const top: readonly ReceiptReadingRow[] = [
  readRow('title', 'Chez Paulette Burgers', 100),
  readRow('orderNumber', '4821', 200),
  readRow('date', 'Livrée le 4 déc. à 20:41', 300, { day: '2026-12-04' }),
  readRow('dish', 'Burger classique', 600, { amount: cents(1390), options: ['Cheddar'], line: { list: 'dishes', index: 0 } }),
  readRow('dish', 'Gyoza', 800, { amount: cents(1300), quantity: 2, line: { list: 'dishes', index: 1 } }),
  readRow('dish', 'Wrap végétarien', 1000, { amount: cents(1190), line: { list: 'dishes', index: 2 } }),
];
const bottom: readonly ReceiptReadingRow[] = [
  readRow('dish', 'Wrap végétarien', 100, { amount: cents(1190), alreadyRead: true, line: { list: 'dishes', index: 2 } }),
  readRow('dish', 'Frites patates douces', 200, { amount: cents(450), line: { list: 'dishes', index: 3 } }),
  readRow('fee', 'Frais de livraison', 300, { amount: cents(299), line: { list: 'fees', index: 0 } }),
  readRow('total', 'Total', 400, { amount: cents(4629) }),
];

function twoCaptures(names: readonly (string | undefined)[]): ReceiptReading {
  const both = names.includes('bas.png');
  const captures = names.map((name): ReceiptCaptureReading => ({
    status: 'read',
    platform: 'deliveroo',
    rows: name === 'bas.png' ? bottom : top,
    useless: false,
  }));
  const wrap = {
    label: 'Wrap végétarien',
    quantity: 1,
    amounts: [cents(1190)],
    sources: [{ capture: 0, row: 5 }, ...(both ? [{ capture: 1, row: 0 }] : [])],
  };
  const order: ReceiptOrder = {
    platform: 'deliveroo',
    title: 'Chez Paulette Burgers',
    date: '2026-12-04',
    orderNumber: '4821',
    dishes: [
      { ...dish('Burger classique', 1390, 3), options: ['Cheddar'] },
      { label: 'Gyoza', quantity: 2, amounts: [cents(650), cents(650)], sources: [{ capture: 0, row: 4 }] },
      wrap,
      ...(both ? [{ ...dish('Frites patates douces', 450, 1), sources: [{ capture: 1, row: 1 }] }] : []),
    ],
    fees: both ? [{ ...charge('Frais de livraison', 299, 2), sources: [{ capture: 1, row: 2 }] }] : [],
    discounts: [],
    ...(both ? { total: cents(4629), amount: cents(4629), check: { state: 'checked' } } : { check: { state: 'unchecked' } }),
  };
  return { kind: 'order', order, captures };
}

function readingOf(names: readonly (string | undefined)[]): ReceiptReading {
  if (names.includes('haut.png')) {
    return twoCaptures(names);
  }
  const captures = names.map(captureRead);
  if (names.includes('chat.png') || names.length === 0) {
    return { kind: 'nothing', captures };
  }
  if (names.includes('comptoir.png')) {
    return {
      kind: 'severalOrders',
      orders: [
        { title: 'Chez Paulette Burgers', orderNumber: '4821', total: cents(6518) },
        { title: 'Le Comptoir à Nouilles', orderNumber: '7315', total: cents(2949) },
      ],
      captures,
    };
  }
  if (names.includes('promo.png')) {
    return { kind: 'order', order: { ...paulette, discounts: [charge('Code promo', 800, 8)], total: cents(5718) }, captures };
  }
  if (names.includes('enorme.png')) {
    const dishes = Array.from({ length: 101 }, (_, row) => dish(`Plat ${String(row + 1)}`, 100, row));
    return { kind: 'order', order: { ...paulette, dishes, fees: [], total: cents(10_100), amount: cents(10_100) }, captures };
  }
  return { kind: 'order', order: paulette, captures };
}

const token = 'demo-token-of-the-ticket-import-tests-01';
const nbsp = '\u00a0';
const shown = (text: string) => text.replace(/\s+/g, ' ');
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const picture = (name: string) => new File([new Uint8Array([1])], name, { type: 'image/png' });
const gallery = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]');
  if (input === null) {
    throw new Error('no gallery');
  }
  return input;
};

afterEach(() => {
  vi.restoreAllMocks();
  reader.kept = true;
  reader.unloadable = false;
  reader.held.clear();
  reader.failures.clear();
  reader.unreduced.clear();
  reader.reduced = [];
});

/** A new expense, « Remplir depuis un ticket » touched, the captures given to the gallery it opens. */
async function importing(...names: readonly string[]) {
  return importingIn({}, ...names);
}

/** As `importing`, on a group opened with `options`. */
async function importingIn(options: Parameters<typeof openGroup>[2], ...names: readonly string[]) {
  const opened = await openGroup(token, '/nouvelle-depense', options);
  const { user } = opened;
  const click = vi.spyOn(gallery(), 'click');
  await user.click(screen.getByRole('button', { name: /^Remplir depuis un ticket/ }));
  // The gallery opens in the touch on the card.
  expect(click).toHaveBeenCalledOnce();
  await user.upload(gallery(), names.map(picture));
  return opened;
}

describe('an expense with a receipt, on the expense’s step', () => {
  it('reads the captures, fills the title, the amount and the day, and opens the split once read', async () => {
    reader.held.set('paulette.png', () => undefined);
    await importing('paulette.png');
    // A receipt fills an expense, it is no type of its own: the title stays, and the band of the captures takes the place of the card.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouvelle dépense');
    expect(screen.queryByRole('button', { name: /^Remplir depuis un ticket/ })).toBeNull();
    expect(screen.getByText('Lecture… capture 1 sur 1')).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Passer à la répartition' }).disabled).toBe(true);
    // The fields stay to type while the reading goes.
    expect(field('Quoi').disabled).toBe(false);
    reader.held.get('paulette.png')?.();
    expect(await screen.findByText('1 capture lue')).toBeDefined();
    expect(screen.getByText('Vérifie le titre, le montant et la date.')).toBeDefined();
    // The group's instance keeps no images: the band promises nothing.
    expect(screen.getByText('Capture pas gardée sur cette instance.')).toBeDefined();
    // The lines read are given on the split's step: no card of a split already precised on the expense's step.
    expect(screen.queryByText('Répartition précisée')).toBeNull();
    expect([field('Quoi').value, field('Montant').value]).toStrictEqual(['Chez Paulette Burgers', '65,18']);
    expect(screen.getByText('4 déc.')).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Passer à la répartition' }).disabled).toBe(false);
    // Nothing to save on this step: the lines read are assigned on the next.
    expect(screen.queryByRole('button', { name: 'Ajouter à parts égales' })).toBeNull();
  });

  it('weighs the expenses entered from a receipt more for the tags while the receipt is read', async () => {
    // Two orders of the same day, one from a receipt: a tie that the receipt breaks, the most recent tag winning without it.
    const title = 'Chez Paulette Burgers';
    const more = [
      change({ id: 'op-burgers-1', date: '2026-11-01', title, captures: [{ version: 'a'.repeat(22) }], tags: { category: 't-groceries' } }),
      change({ id: 'op-burgers-2', date: '2026-11-01', title, tags: { category: 't-restaurant' } }),
    ];
    await importingIn({ group: testTaggedGroup, more }, 'paulette.png');
    expect(await screen.findByText('1 capture lue')).toBeDefined();
    const tags = screen.getByRole('group', { name: 'Étiquettes' });
    expect(within(tags).getByRole('button', { name: 'Courses, proposée, toucher pour choisir' })).toBeDefined();
  });

  it('says the download of the reader on a first use, then the reading', async () => {
    reader.kept = false;
    reader.held.set('paulette.png', () => undefined);
    await importing('paulette.png');
    expect(await screen.findByText('Préparation de la lecture (2 Mo)…')).toBeDefined();
    reader.held.get('paulette.png')?.();
    expect(await screen.findByText('1 capture lue')).toBeDefined();
  });

  it('offline without the reader, says why and goes on without the receipt, what was typed kept', async () => {
    reader.failures.set('paulette.png', 'offline');
    const { user } = await importing('paulette.png');
    expect(await screen.findByText('1 capture en attente')).toBeDefined();
    expect(screen.getByText("Hors ligne, et le lecteur n'est pas encore sur le téléphone : lues dès que le réseau revient.")).toBeDefined();
    await user.type(field('Quoi'), 'Burgers');
    await user.click(screen.getByRole('button', { name: 'Continuer sans le ticket' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouvelle dépense');
    expect(field('Quoi').value).toBe('Burgers');
    expect(screen.getByRole('button', { name: 'Ajouter à parts égales' })).toBeDefined();
  });

  it('offline before the phone kept the reading of the captures, waits for the network', async () => {
    reader.unloadable = true;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await importing('paulette.png');
    expect(await screen.findByText('1 capture en attente')).toBeDefined();
  });

  it('online, says a reading of the captures the server no longer has as a reader that failed', async () => {
    reader.unloadable = true;
    await importing('paulette.png');
    expect(await screen.findByText('Lecture impossible sur ce téléphone')).toBeDefined();
  });

  it('says a reader that failed twice', async () => {
    reader.failures.set('paulette.png', 'failed');
    await importing('paulette.png');
    expect(await screen.findByText('Lecture impossible sur ce téléphone')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Continuer sans le ticket' })).toBeDefined();
  });

  it('asks before going on without the receipt when the captures read before the failure gave lines', async () => {
    reader.failures.set('promo.png', 'failed');
    const { user } = await importing('paulette.png', 'promo.png');
    await screen.findByText('Lecture impossible sur ce téléphone');
    await user.click(screen.getByRole('button', { name: 'Continuer sans le ticket' }));
    expect(screen.getByText('Retirer les 2 captures et les 7 lignes lues ?')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Oui, retirer' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouvelle dépense');
  });

  it('says a capture nothing was recognized on, not kept, and back to a plain expense once the message is closed', async () => {
    // A file the browser cannot draw is said the same.
    reader.failures.set('enorme.png', 'unreadable');
    const { user } = await importing('enorme.png');
    expect(await screen.findByText('Capture non valide')).toBeDefined();
    expect(screen.getByText("Elle n'a pas été gardée.")).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouvelle dépense');
  });

  it('reads on without a capture nothing was recognized on, and says it', async () => {
    await importing('paulette.png', 'chat.png');
    expect(await screen.findByText('1 capture lue')).toBeDefined();
    expect(screen.getByText('1 capture non valide, pas gardée.')).toBeDefined();
    expect(field('Quoi').value).toBe('Chez Paulette Burgers');
  });

  it('pauses on two orders mixed, names them, and reads on once the capture of too many is taken out by its cross', async () => {
    const { user } = await importing('paulette.png', 'comptoir.png');
    expect(await screen.findByText('Ces captures viennent de 2 commandes')).toBeDefined();
    expect(screen.getByText('Chez Paulette Burgers et Le Comptoir à Nouilles. Retire celles qui ne vont pas avec ta dépense.')).toBeDefined();
    expect(screen.getByText('2 captures, 2 commandes')).toBeDefined();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Passer à la répartition' }).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Retirer la capture 2' }));
    expect(await screen.findByText('1 capture lue')).toBeDefined();
    expect(screen.queryByText('Ces captures viennent de 2 commandes')).toBeNull();
  });

  it('keeps an amount typed before, says the receipt’s and takes it on a touch', async () => {
    const { user } = await openGroup(token, '/nouvelle-depense');
    await user.type(field('Montant'), '60');
    await user.click(screen.getByRole('button', { name: /^Remplir depuis un ticket/ }));
    await user.upload(gallery(), picture('paulette.png'));
    expect(await screen.findByText(shown(`Montant tapé 60,00${nbsp}€, le ticket dit 65,18${nbsp}€.`))).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Prendre 65,18\s€$/ }));
    expect(field('Montant').value).toBe('65,18');
    expect(screen.queryByText(/^Montant tapé/)).toBeNull();
  });

  it('says on the split an amount typed apart from the receipt’s as the amount typed, never as the receipt’s', async () => {
    const { user } = await openGroup(token, '/nouvelle-depense');
    await user.type(field('Montant'), '60');
    await user.click(screen.getByRole('button', { name: /^Remplir depuis un ticket/ }));
    await user.upload(gallery(), picture('paulette.png'));
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    expect(screen.getByText(shown(`les montants à part font 65,18${nbsp}€, le montant saisi est 60,00${nbsp}€`))).toBeDefined();
  });

  it('says what was paid under the amount when the receipt has a discount', async () => {
    await importing('promo.png');
    expect(await screen.findByText(shown(`57,18${nbsp}€ payés, 8,00${nbsp}€ de remise`))).toBeDefined();
    expect(field('Montant').value).toBe('65,18');
  });

  it('says before saving an order of more separate amounts than an expense holds', async () => {
    await importing('enorme.png');
    expect(await screen.findByText('Cette dépense compte 101 lignes : 100 au plus.')).toBeDefined();
  });

  it('asks before going back to a plain expense with read lines, from the band, then keeps what was typed', async () => {
    const { user } = await importing('haut.png', 'bas.png');
    await screen.findByText('2 captures lues');
    // The sheet of the types offers no receipt to leave.
    await user.click(screen.getByRole('button', { name: 'Nouvelle dépense, changer de type' }));
    expect(within(screen.getByRole('dialog', { name: 'Type' })).queryByRole('button', { name: /ticket/ })).toBeNull();
    await user.click(within(screen.getByRole('dialog', { name: 'Type' })).getByRole('button', { name: 'Fermer' }));
    await user.click(screen.getByRole('button', { name: 'Continuer sans le ticket' }));
    expect(screen.getByText('Retirer les 2 captures et les 6 lignes lues ?')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Garder le ticket' }));
    expect(screen.getByText('2 captures lues')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Continuer sans le ticket' }));
    await user.click(screen.getByRole('button', { name: 'Oui, retirer' }));
    expect(screen.queryByText('2 captures lues')).toBeNull();
    expect(screen.getByRole('button', { name: /^Remplir depuis un ticket/ })).toBeDefined();
    expect([field('Quoi').value, field('Montant').value]).toStrictEqual(['Chez Paulette Burgers', '46,29']);
    expect(screen.getByRole('button', { name: 'Ajouter à parts égales' })).toBeDefined();
  });

  it('goes on without a capture still being read, from the band, nothing read to ask about', async () => {
    reader.held.set('paulette.png', () => undefined);
    const { user } = await importing('paulette.png');
    await user.click(screen.getByRole('button', { name: 'Continuer sans le ticket' }));
    expect(screen.queryByText('Lecture… capture 1 sur 1')).toBeNull();
    expect(screen.getByRole('button', { name: /^Remplir depuis un ticket/ })).toBeDefined();
    // The reading that ends afterwards fills nothing, and a new import reads.
    reader.held.get('paulette.png')?.();
    await user.click(screen.getByRole('button', { name: /^Remplir depuis un ticket/ }));
    await user.upload(gallery(), picture('promo.png'));
    expect(await screen.findByText('1 capture lue')).toBeDefined();
    expect(screen.getByText(shown(`57,18${nbsp}€ payés, 8,00${nbsp}€ de remise`))).toBeDefined();
  });

  it('goes on without the receipt from the pause on two orders, the order read before asked about', async () => {
    const { user } = await importing('paulette.png', 'comptoir.png');
    await screen.findByText('Ces captures viennent de 2 commandes');
    await user.click(screen.getByRole('button', { name: 'Continuer sans le ticket' }));
    await user.click(screen.getByRole('button', { name: 'Oui, retirer' }));
    expect(screen.queryByText('Ces captures viennent de 2 commandes')).toBeNull();
    expect(screen.getByRole('button', { name: /^Remplir depuis un ticket/ })).toBeDefined();
  });

  it('asks nothing about the read lines while the expense is saved', async () => {
    const { user } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    await user.click(within(screen.getByRole('list', { name: 'Montants à part' })).getByRole('button', { name: /^Burger classique Cheddar/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: /^Partager les 4 à/ }));
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.click(await screen.findByRole('button', { name: 'Continuer sans le ticket' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    expect(screen.getByText('Retirer la capture et les 7 lignes lues ?')).toBeDefined();
    // Read in the same turn: the phone has not kept the expense yet.
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(screen.getByRole('button', { name: 'Enregistrement…' })).toBeDefined();
    expect(screen.queryByText('Retirer la capture et les 7 lignes lues ?')).toBeNull();
  });

  it('counts the captures as a change: the cross asks first, and the reader stops with the form', async () => {
    const { user } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    const closed = reader.closed;
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(screen.getByText('Abandonner ? Les captures lues seront perdues.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Oui, abandonner' }));
    await waitFor(() => {
      expect(reader.closed).toBe(closed + 1);
    });
  });

  it('leaves a gallery closed without a capture on a new expense', async () => {
    const { user } = await openGroup(token, '/nouvelle-depense');
    await user.type(field('Quoi'), 'Burgers');
    await user.click(screen.getByRole('button', { name: /^Remplir depuis un ticket/ }));
    await user.upload(gallery(), []);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nouvelle dépense');
    expect(screen.getByRole('button', { name: /^Remplir depuis un ticket/ })).toBeDefined();
    expect(field('Quoi').value).toBe('Burgers');
  });

  it('offers no receipt on an expense modified', async () => {
    await openGroup(token, '/operations/op-shopping/modifier');
    expect(await screen.findByRole('heading', { level: 1, name: 'Modifier la dépense' })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Remplir depuis un ticket/ })).toBeNull();
  });

  it('asks before leaving a capture still being read for a reimbursement, nothing yet in the form', async () => {
    reader.held.set('paulette.png', () => undefined);
    const { user } = await importing('paulette.png');
    await user.click(screen.getByRole('button', { name: 'Nouvelle dépense, changer de type' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Type' })).getByRole('button', { name: 'Remboursement' }));
    expect(within(screen.getByRole('dialog', { name: 'Passer en remboursement ?' })).getByText('Rien de cette dépense ne sera gardé.')).toBeDefined();
  });

  it('asks before leaving its captures for a reimbursement, which takes the amount read', async () => {
    const { user } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    const choose = async () => {
      await user.click(screen.getByRole('button', { name: 'Nouvelle dépense, changer de type' }));
      await user.click(within(screen.getByRole('dialog', { name: 'Type' })).getByRole('button', { name: 'Remboursement' }));
    };
    await choose();
    expect(within(screen.getByRole('dialog', { name: 'Passer en remboursement ?' })).getByText('Seul le montant sera gardé.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Garder la dépense' }));
    expect(screen.getByText('1 capture lue')).toBeDefined();
    await choose();
    await user.click(screen.getByRole('button', { name: 'Passer en remboursement' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Remboursement' })).toBeDefined();
    expect(field('Montant').value).toBe('65,18');
  });
});

describe('an expense with a receipt, on the split’s step', () => {
  it('has no tabs, says the dishes to assign, asks before saving them without anyone, then saves every line read', async () => {
    const { user, posted } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByText('1 capture · total contrôlé')).toBeDefined();
    expect(screen.getByText(shown(`plats et frais retombent sur 65,18${nbsp}€`))).toBeDefined();
    expect(screen.getByText('5 plats à attribuer')).toBeDefined();
    expect(screen.getAllByText('à attribuer')).toHaveLength(5);

    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    const question = screen.getByRole('dialog', { name: 'Il reste 5 plats à attribuer' });
    expect(question.textContent).toContain("Alice et moi n'avons encore rien. La dépense comptera dans les soldes une fois complète.");
    await user.click(within(question).getByRole('button', { name: 'Continuer la répartition' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posted).toHaveLength(0);

    // A dish given to someone in its sheet, the others to the members checked in one touch.
    const items = screen.getByRole('list', { name: 'Montants à part' });
    await user.click(within(items).getByRole('button', { name: /^Burger classique Cheddar/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Alice' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    expect(screen.getByText('4 plats à attribuer')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Partager les 4 à 2' }));
    expect(screen.getByText('Tout est attribué')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).toMatchObject({
      title: 'Chez Paulette Burgers',
      date: '2026-12-04',
      entry: {
        version: 2,
        total: 6518,
        items: [
          { label: 'Burger classique', description: 'Cheddar, Sauce barbecue', amount: 1390, members: ['m1'] },
          { label: 'Burger classique', description: 'Bacon', amount: 1390, members: ['m2', 'm1'] },
          { label: 'Menu poulet croustillant', amount: 1550, members: ['m2', 'm1'] },
          { label: 'Wrap végétarien', amount: 1190, members: ['m2', 'm1'] },
          { label: 'Frites patates douces', amount: 450, members: ['m2', 'm1'] },
          { label: 'Frais de service', amount: 249, members: ['m2', 'm1'] },
          { label: 'Frais de livraison', amount: 299, members: ['m2', 'm1'] },
        ],
      },
    });
    // An instance without images: no capture reduced, none cited.
    expect(posted[0]).not.toHaveProperty('captures');
    expect(reader.reduced).toStrictEqual([]);
  });

  it('saves the dishes nobody took to complete, the fees read marked as common costs', async () => {
    const { user, posted } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await user.click(screen.getByRole('button', { name: 'Enregistrer à compléter' }));
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    const left = { id: expect.any(String) as string, members: [] };
    const fee = { id: expect.any(String) as string, members: ['m2', 'm1'], common: true };
    expect(posted[0]).toMatchObject({
      entry: {
        version: 3,
        total: 6518,
        participants: ['m2', 'm1'],
        lines: [],
        items: [left, left, left, left, left, { ...fee, amount: 249 }, { ...fee, amount: 299 }],
      },
    });
    expect(await screen.findByRole('link', { name: 'Compléter' })).toBeDefined();
  });

  it('says an excess over the receipt in its band and refuses to save it', async () => {
    const { user, posted } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    const items = screen.getByRole('list', { name: 'Montants à part' });
    await user.click(within(items).getByRole('button', { name: /^Menu poulet croustillant/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    const amount = within(sheet).getByLabelText<HTMLInputElement>('Montant');
    await user.clear(amount);
    await user.type(amount, '21,50');
    await user.click(within(sheet).getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Partager les 4 à 1' }));
    expect(screen.getByText(shown(`1 capture · 6,00${nbsp}€ de trop`))).toBeDefined();
    expect(screen.getByText(shown(`les montants à part font 71,18${nbsp}€, le ticket dit 65,18${nbsp}€`))).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(screen.getByText("Corrige l'écart avant d'ajouter")).toBeDefined();
    expect(posted).toHaveLength(0);
  });

  it('folds the share of each under the lines, with what is left, and unfolds it on each member checked', async () => {
    const { user } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    // No amount to type for a member: the lines are the split.
    expect(screen.queryByLabelText('Montant de Alice')).toBeNull();
    const shares = screen.getByRole('button', { name: /^Part de chacun/ });
    expect(shares.getAttribute('aria-expanded')).toBe('false');
    expect(shown(shares.textContent)).toBe(shown(`Part de chacunreste 0,00${nbsp}€`));
    const items = screen.getByRole('list', { name: 'Montants à part' });
    await user.click(within(items).getByRole('button', { name: /^Burger classique Cheddar/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Alice' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Partager les 4 à 2' }));
    await user.click(shares);
    expect(screen.getByLabelText('Part de Alice').textContent).toBe('39,54');
    expect(screen.getByLabelText(/^Part de Bruno/).textContent).toBe('25,64');
  });

  it('unfolds the share of each on a member left at nothing, said under their name, and saves nothing', async () => {
    const { user, posted } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    const items = screen.getByRole('list', { name: 'Montants à part' });
    await user.click(within(items).getByRole('button', { name: /^Burger classique Cheddar/ }));
    const cheddar = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(cheddar).getByRole('button', { name: 'Alice' }));
    await user.click(within(cheddar).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Partager les 4 à 2' }));
    await user.click(screen.getByRole('button', { name: /^Chez Paulette Burgers/ }));
    await user.click(screen.getByRole('button', { name: 'Chloé' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    // The fees follow the members checked: Chloé taken out of them, nothing of the order is hers.
    for (const fee of ['Frais de service', 'Frais de livraison']) {
      await user.click(within(screen.getByRole('list', { name: 'Montants à part' })).getByRole('button', { name: new RegExp(`^${fee}`) }));
      const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
      await user.click(within(sheet).getByRole('button', { name: 'Chloé' }));
      await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    }
    const shares = screen.getByRole('button', { name: /^Part de chacun/ });
    expect(shares.getAttribute('aria-expanded')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(posted).toHaveLength(0);
    expect(shares.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Part à 0,00 €.')).toBeDefined();
    // Chloé given the fees again: the message goes, the share of each stays unfolded on her share.
    await user.click(within(screen.getByRole('list', { name: 'Montants à part' })).getByRole('button', { name: /^Frais de service/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Chloé' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    expect(screen.queryByText('Part à 0,00 €.')).toBeNull();
    expect(shares.getAttribute('aria-expanded')).toBe('true');
  });

  it('says what is missing goes to the rest, in the band and in the share of each', async () => {
    const { user } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Retirer le montant à part Frites patates douces' }));
    expect(screen.getByText(shown(`1 capture · il manque 4,50${nbsp}€`))).toBeDefined();
    expect(screen.getByText('va au reste, partagé entre les 2')).toBeDefined();
    expect(shown(screen.getByRole('button', { name: /^Part de chacun/ }).textContent)).toBe(shown(`Part de chacunreste 4,50${nbsp}€`));
  });

  it('says what is missing shared only by the members without an amount typed before the import', async () => {
    const { user } = await openGroup(token, '/nouvelle-depense');
    await user.type(field('Montant'), '65,18');
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Préciser la répartition' }));
    await user.type(screen.getByLabelText('Montant de Alice'), '10');
    await user.click(screen.getByRole('button', { name: 'Revenir à la dépense' }));
    await user.click(screen.getByRole('button', { name: /^Remplir depuis un ticket/ }));
    await user.upload(gallery(), picture('paulette.png'));
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Retirer le montant à part Frites patates douces' }));
    await user.click(screen.getByRole('button', { name: 'Retirer le montant à part Wrap végétarien' }));
    expect(screen.getByText(shown(`1 capture · il manque 6,40${nbsp}€`))).toBeDefined();
    expect(screen.getByText('va au reste')).toBeDefined();
  });

  it('opens a dish on where it was read, says its label retouched, and the total with the amount typed', async () => {
    const { user } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    const items = screen.getByRole('list', { name: 'Montants à part' });
    await user.click(within(items).getByRole('button', { name: /^Burger classique Cheddar/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    expect(within(sheet).getByText('Lu sur la capture 1')).toBeDefined();
    expect(within(sheet).getByRole('img', { name: 'La ligne lue sur la capture 1' })).toBeDefined();
    expect(within(sheet).queryByText(/^Le nom lu reste sur la capture/)).toBeNull();
    await user.type(within(sheet).getByLabelText('Quoi (facultatif)'), ' maison');
    expect(within(sheet).getByText(/^Le nom lu reste sur la capture/)).toBeDefined();
    const amount = within(sheet).getByLabelText<HTMLInputElement>('Montant');
    await user.clear(amount);
    await user.type(amount, '19,90');
    expect(within(sheet).getByText(shown(`Avec 19,90${nbsp}€ : encore 6,00${nbsp}€ de trop.`))).toBeDefined();
    await user.click(within(sheet).getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    // Over the total, no line is marked: the band and the share of each say it.
    expect(shown(screen.getByRole('button', { name: /^Part de chacun/ }).textContent)).toBe(shown(`Part de chacun6,00${nbsp}€ de trop`));
    expect(document.querySelectorAll('[data-over="true"]')).toHaveLength(1);
    await user.click(within(items).getByRole('button', { name: /^Burger classique maison Cheddar/ }));
    const again = screen.getByRole('dialog', { name: 'Montant à part' });
    expect(within(again).getByText(shown(`Avec 19,90${nbsp}€ : encore 6,00${nbsp}€ de trop.`))).toBeDefined();
    await user.clear(within(again).getByLabelText('Montant'));
    await user.type(within(again).getByLabelText('Montant'), '13,90');
    expect(within(again).getByText(shown(`Avec 13,90${nbsp}€ : les lignes font le total.`))).toBeDefined();
  });

  it('reads a capture added on the split, nothing saved meanwhile, its discount then for everyone checked', async () => {
    const { user, posted } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    // Every dish given: the expense could be saved, but for the capture then added.
    await user.click(within(screen.getByRole('list', { name: 'Montants à part' })).getByRole('button', { name: /^Burger classique Cheddar/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Tous' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Partager les 4 à 1' }));
    expect(screen.getByRole('button', { name: 'Ajouter' }).getAttribute('aria-disabled')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Ajouter une capture' }));
    reader.held.set('promo.png', () => undefined);
    await user.upload(gallery(), picture('promo.png'));
    expect(await screen.findByText('Lecture… capture 2 sur 2')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Ajouter' }).getAttribute('aria-disabled')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(posted).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Montant à part ou remise' }).closest('fieldset')?.disabled).toBe(true);
    reader.held.get('promo.png')?.();
    expect(await screen.findByText('2 captures · total contrôlé')).toBeDefined();
    const items = screen.getByRole('list', { name: 'Montants à part' });
    expect(within(items).getByRole('button', { name: /^Code promo/ }).textContent).toContain('remise');
    expect(screen.getByText(shown(`57,18${nbsp}€ payés par moi · 4 déc.`))).toBeDefined();
  });

  it('goes on without the receipt from the split, asked first, back to a plain split with its tabs', async () => {
    reader.failures.set('promo.png', 'failed');
    const { user, posted } = await importing('paulette.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter une capture' }));
    await user.upload(gallery(), picture('promo.png'));
    await screen.findByText('Lecture impossible sur ce téléphone');
    await user.click(screen.getByRole('button', { name: 'Continuer sans le ticket' }));
    expect(screen.getByText(/^Retirer les 2 captures et les \d+ lignes lues \?$/)).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Oui, retirer' }));
    expect(screen.getByRole('tablist')).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Part de chacun/ })).toBeNull();
    expect(posted).toHaveLength(0);
  });
});

describe('the viewer of the captures of an import', () => {
  /** The order in two captures read, on the split's step. */
  async function onTheSplit() {
    const opened = await importing('haut.png', 'bas.png');
    await screen.findByText('2 captures lues');
    await opened.user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    return opened;
  }
  const viewer = () => screen.getByRole('dialog', { name: /^Capture \d sur \d$/ });
  const capture = (rank: number) => within(viewer()).getByRole('region', { name: `Capture ${String(rank)}` });
  const lineTexts = (rank: number) =>
    within(capture(rank))
      .getAllByRole('listitem')
      .filter((item) => item.closest('ul')?.getAttribute('aria-label') === null)
      .map((item) => shown(item.textContent));

  it('opens from the band on the capture touched, its rows framed, what was read on it listed, and goes from one capture to the other', async () => {
    const { user } = await onTheSplit();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    expect(viewer().getAttribute('aria-labelledby')).not.toBeNull();
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 2 sur 2');
    expect(shown(within(capture(2)).getByRole('heading', { level: 2 }).parentElement?.textContent ?? '')).toBe('Lu sur la capture 24 lignes');
    // The wrap read at the bottom of the first capture, counted once; the fee and the total, in their colours.
    expect(lineTexts(2)).toStrictEqual([
      shown(`Wrap végétariencompté une fois11,90${nbsp}€`),
      shown(`Frites patates douces4,50${nbsp}€`),
      shown(`Frais de livraison2,99${nbsp}€`),
      shown(`Total46,29${nbsp}€`),
    ]);
    expect([...capture(2).querySelectorAll('rect')].map((frame) => frame.dataset.kind)).toStrictEqual(['alreadyRead', 'dish', 'fee', 'sum']);
    expect(within(capture(2)).getByRole('list', { name: 'Légende' }).textContent).toBe('PlatFraisTotalInfosDéjà lu');

    await user.click(within(viewer()).getByRole('button', { name: 'Aller à la capture 1' }));
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 1 sur 2');
    expect(capture(2).hasAttribute('inert')).toBe(true);
    await user.keyboard('{ArrowRight}');
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 2 sur 2');
    expect([capture(1).hasAttribute('inert'), capture(2).hasAttribute('inert')]).toStrictEqual([true, false]);
    await user.keyboard('{ArrowRight}');
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 2 sur 2');
    await user.keyboard('{ArrowLeft}');
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 1 sur 2');
    // From a line of the capture left, the arrows still slide: the focus kept in the viewer.
    within(capture(1)).getAllByRole('button')[0]?.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(viewer());
    await user.keyboard('{ArrowLeft}');
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 1 sur 2');
    // The head of the receipt first, then a dish with its choice under its name, a dish ordered twice in one line, its two separate amounts told.
    expect(lineTexts(1)).toStrictEqual([
      'Chez Paulette Burgers',
      'Commande n° 4821',
      '4 déc.',
      shown(`Burger classiqueCheddar13,90${nbsp}€`),
      shown(`Gyoza2 × 6,50${nbsp}€13,00${nbsp}€`),
      shown(`Wrap végétarien11,90${nbsp}€`),
    ]);
    // A dish framed with its option under it.
    const cheddar = capture(1).querySelectorAll('rect')[3];
    expect(Number(cheddar?.getAttribute('height'))).toBeGreaterThan(60 + 60 * 1.6);

    await user.click(within(viewer()).getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('dialog', { name: /^Capture/ })).toBeNull();
  });

  it('opens the separate amount of a line touched, over the viewer, and says the total again once it is changed', async () => {
    const { user } = await onTheSplit();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 1' }));
    await user.click(within(capture(1)).getByRole('button', { name: /^Gyoza/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    // From the viewer, the sheet has no way back to it: the viewer is under it.
    expect(within(sheet).getByText('Lu sur la capture 1')).toBeDefined();
    expect(within(sheet).queryByRole('button', { name: 'Voir la capture' })).toBeNull();
    const amount = within(sheet).getByLabelText<HTMLInputElement>('Montant');
    expect(amount.value).toBe('6,50');
    await user.clear(amount);
    await user.type(amount, '7,50');
    await user.click(within(sheet).getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog', { name: 'Montant à part' })).toBeNull();
    // Back on the viewer, the line says what the form says now, no mark on it, the excess in the head of the list.
    expect(lineTexts(1)[4]).toBe(shown(`Gyoza2 lignes14,00${nbsp}€`));
    expect(shown(within(capture(1)).getByRole('heading', { level: 2 }).parentElement?.textContent ?? '')).toBe(
      shown(`Lu sur la capture 16 lignes · 1,00${nbsp}€ de trop`),
    );
    // The head of the receipt opens nothing.
    expect(within(capture(1)).queryByRole('button', { name: /^Chez Paulette/ })).toBeNull();
  });

  it('opens from the sheet of a read line on its capture, over the sheet, with nothing to touch', async () => {
    const { user } = await onTheSplit();
    await user.click(within(screen.getByRole('list', { name: 'Montants à part' })).getByRole('button', { name: /^Frites patates douces/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Voir la capture' }));
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 2 sur 2');
    expect(within(viewer()).queryByRole('button', { name: /^Retirer/ })).toBeNull();
    expect(within(capture(2)).queryByRole('button', { name: /^Frites/ })).toBeNull();
    await user.click(within(viewer()).getByRole('button', { name: 'Fermer' }));
    expect(screen.getByRole('dialog', { name: 'Montant à part' })).toBeDefined();
  });

  it('takes a capture out, says the lines that leave with it and where their amount goes, then reads the order again', async () => {
    const { user } = await onTheSplit();
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    await user.click(within(viewer()).getByRole('button', { name: 'Retirer la capture 2' }));
    const removal = screen.getByRole('dialog', { name: 'Retirer la capture 2 ?' });
    // The wrap, read on the first capture too, stays.
    expect(
      within(removal)
        .getAllByRole('listitem')
        .map((item) => shown(item.textContent)),
    ).toStrictEqual([shown(`Frites patates douces4,50${nbsp}€`), shown(`Frais de livraison2,99${nbsp}€`)]);
    expect(within(removal).getByText(shown(`Leur montant (7,49${nbsp}€) va au reste.`))).toBeDefined();
    await user.click(within(removal).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('dialog', { name: /^Retirer/ })).toBeNull();
    expect(within(viewer()).getByRole('heading', { level: 1 }).textContent).toBe('Capture 2 sur 2');

    await user.click(within(viewer()).getByRole('button', { name: 'Retirer la capture 2' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Retirer la capture 2 ?' })).getByRole('button', { name: 'Retirer la capture' }));
    // Back on the capture before, the order read on it alone.
    expect(await within(viewer()).findByText('Capture 1 sur 1')).toBeDefined();
    await user.click(within(viewer()).getByRole('button', { name: 'Fermer' }));
    const items = screen.getByRole('list', { name: 'Montants à part' });
    expect(within(items).queryByRole('button', { name: /^Frites/ })).toBeNull();
    expect(within(items).queryByRole('button', { name: /^Frais de livraison/ })).toBeNull();
    expect(within(items).getByRole('button', { name: /^Wrap végétarien/ })).toBeDefined();
    // Their amount goes to the rest.
    expect(screen.getByText(shown(`1 capture · il manque 7,49${nbsp}€`))).toBeDefined();
  });

  it('opens from the band of the expense’s step, and its last capture taken out leaves a plain expense', async () => {
    const { user } = await importing('haut.png');
    await screen.findByText('1 capture lue');
    await user.click(screen.getByRole('button', { name: 'Voir la capture 1' }));
    // A line touched opens its sheet on this step too.
    await user.click(within(capture(1)).getByRole('button', { name: /^Wrap végétarien/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Bruno (moi)' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    await user.click(within(viewer()).getByRole('button', { name: 'Retirer la capture 1' }));
    const removal = screen.getByRole('dialog', { name: 'Retirer la capture 1 ?' });
    expect(within(removal).getByText("C'est la seule capture : la dépense redevient une dépense sans ticket.")).toBeDefined();
    await user.click(within(removal).getByRole('button', { name: 'Retirer la capture' }));
    expect(screen.queryByRole('dialog', { name: /^Capture/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Nouvelle dépense, changer de type' })).toBeDefined();
    expect(field('Quoi').value).toBe('Chez Paulette Burgers');
  });
});

describe('the captures kept with an expense with a receipt', () => {
  const withPhotos = groupResponseSchema.parse({ ...testGroup, photos: true });

  /** The order of `importing` assigned on the split's step and saved: a dish to Alice, the others to both checked. */
  async function saved(user: Awaited<ReturnType<typeof importing>>['user']) {
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    const items = screen.getByRole('list', { name: 'Montants à part' });
    await user.click(within(items).getByRole('button', { name: /^Burger classique Cheddar/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Alice' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: 'Partager les 4 à 2' }));
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
  }

  it('says which captures will be kept, then sends the useful ones, each reduced once, before the expense that cites them', async () => {
    const sent: string[] = [];
    const { user, posted } = await importingIn(
      {
        group: withPhotos,
        down: (url, init) => {
          if (init?.method === 'PUT' && url.includes('/captures/')) {
            sent.push(url);
          }
          return false;
        },
      },
      'paulette.png',
      'redite.png',
    );
    await screen.findByText('2 captures lues');
    expect(screen.getByText('1 capture sera gardée, visible par tout le groupe.')).toBeDefined();
    expect(screen.getByText('Capture 2 : rien de nouveau, pas gardée.')).toBeDefined();
    await saved(user);
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(reader.reduced).toStrictEqual(['paulette.png']);
    expect(sent).toHaveLength(1);
    const cited = posted[0] && 'captures' in posted[0] ? posted[0].captures : undefined;
    expect(cited).toHaveLength(1);
    expect(sent[0]).toContain(`/captures/${cited?.[0]?.version ?? ''}`);
    // All kept: no band.
    expect(await screen.findByRole('heading', { name: 'Chez Paulette Burgers' })).toBeDefined();
    expect(screen.queryByText(/non gardée/)).toBeNull();
  });

  it('names every capture that brings nothing new', async () => {
    await importingIn({ group: withPhotos }, 'paulette.png', 'redite.png', 'redite.png');
    await screen.findByText('3 captures lues');
    expect(screen.getByText('Captures 2 et 3 : rien de nouveau, pas gardées.')).toBeDefined();
  });

  it('says the same on the split’s step', async () => {
    const { user } = await importingIn({ group: withPhotos }, 'paulette.png', 'redite.png');
    await screen.findByText('2 captures lues');
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    expect(screen.getByText('2 captures · total contrôlé')).toBeDefined();
    expect(screen.getByText('1 capture sera gardée, visible par tout le groupe.')).toBeDefined();
    expect(screen.getByText('Capture 2 : rien de nouveau, pas gardée.')).toBeDefined();
  });

  it('keeps ten useful captures at most, says so before, and tells the one left out after the saving', async () => {
    const { user, posted } = await importingIn({ group: withPhotos }, ...Array.from({ length: 11 }, () => 'paulette.png'));
    await screen.findByText('11 captures lues');
    expect(screen.getByText('10 captures seront gardées, visibles par tout le groupe.')).toBeDefined();
    expect(screen.getByText('1 de plus pas gardée : 10 au plus par dépense.')).toBeDefined();
    await saved(user);
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    // The one past ten is not even reduced.
    expect(reader.reduced).toHaveLength(10);
    expect(posted[0] && 'captures' in posted[0] ? posted[0].captures : undefined).toHaveLength(10);
    expect(await screen.findByText('1 capture sur 11 non gardée')).toBeDefined();
  });

  it('leaves the captures as they are while those to keep are reduced', async () => {
    reader.held.set('reduce:paulette.png', () => undefined);
    const { user, posted } = await importingIn({ group: withPhotos }, 'paulette.png');
    await screen.findByText('1 capture lue');
    await saved(user);
    await waitFor(() => {
      expect(reader.reduced).toStrictEqual(['paulette.png']);
    });
    const click = vi.spyOn(gallery(), 'click');
    await user.click(screen.getByRole('button', { name: 'Ajouter une capture' }));
    expect(click).not.toHaveBeenCalled();
    await user.upload(gallery(), picture('promo.png'));
    reader.held.get('reduce:paulette.png')?.();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0] && 'captures' in posted[0] ? posted[0].captures : undefined).toHaveLength(1);
    expect(reader.reduced).toStrictEqual(['paulette.png']);
  });

  it('leaves nothing to change while the expense is saved, then everything again when the phone could not keep it', async () => {
    reader.held.set('reduce:paulette.png', () => undefined);
    const { user } = await importingIn({ group: withPhotos }, 'paulette.png');
    await screen.findByText('1 capture lue');
    refuseOutbox();
    const form = () => screen.getByRole('list', { name: 'Montants à part' }).closest('form');
    const question = () => screen.queryByText('Abandonner ? Les captures lues seront perdues.');
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(question()).not.toBeNull();
    await saved(user);
    await waitFor(() => {
      expect(reader.reduced).toStrictEqual(['paulette.png']);
    });
    // Inert: a line touched again now would be missing from the expense being saved. The test environment only carries the attribute, whose
    // effect `depense-avec-ticket.spec.ts` checks in the browsers.
    expect(form()?.hasAttribute('inert')).toBe(true);
    // Left unanswered, it cannot promise to give up an expense being saved.
    expect(question()).toBeNull();
    reader.held.get('reduce:paulette.png')?.();
    expect(await screen.findByText(/^Ce téléphone n'a pas pu garder la saisie/)).toBeDefined();
    expect(form()?.hasAttribute('inert')).toBe(false);
    expect(question()).not.toBeNull();
  });

  it('shows the captures to keep in the viewer, and takes none out by it while they are reduced', async () => {
    reader.held.set('reduce:haut.png', () => undefined);
    const { user, posted } = await importingIn({ group: withPhotos }, 'haut.png', 'bas.png');
    await screen.findByText('2 captures lues');
    expect(screen.getByText('2 captures seront gardées, visibles par tout le groupe.')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Alice' }));
    await user.click(screen.getByRole('button', { name: 'Passer à la répartition' }));
    await user.click(within(screen.getByRole('list', { name: 'Montants à part' })).getByRole('button', { name: /^Burger classique/ }));
    const sheet = screen.getByRole('dialog', { name: 'Montant à part' });
    await user.click(within(sheet).getByRole('button', { name: 'Alice' }));
    await user.click(within(sheet).getByRole('button', { name: 'OK' }));
    await user.click(screen.getByRole('button', { name: /^Partager les \d+ à 2$/ }));
    await user.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(reader.reduced).toStrictEqual(['haut.png']);
    });
    await user.click(screen.getByRole('button', { name: 'Voir la capture 2' }));
    const viewer = screen.getByRole('dialog', { name: 'Capture 2 sur 2' });
    expect(within(viewer).getByText('Frites patates douces')).toBeDefined();
    await user.click(within(viewer).getByRole('button', { name: 'Retirer la capture 2' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Retirer la capture 2 ?' })).getByRole('button', { name: 'Retirer la capture' }));
    expect(within(viewer).getByRole('heading', { level: 1 }).textContent).toBe('Capture 2 sur 2');
    await user.click(within(viewer).getByRole('button', { name: 'Fermer' }));
    reader.held.get('reduce:haut.png')?.();
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(reader.reduced).toStrictEqual(['haut.png', 'bas.png']);
    expect(posted[0] && 'captures' in posted[0] ? posted[0].captures : undefined).toHaveLength(2);
  });

  it('saves the expense without a capture it could not reduce, and says so once on the screen that follows', async () => {
    reader.unreduced.add('paulette.png');
    const { user, posted } = await importingIn({ group: withPhotos }, 'paulette.png');
    await screen.findByText('1 capture lue');
    await saved(user);
    await waitFor(() => {
      expect(posted).toHaveLength(1);
    });
    expect(posted[0]).not.toHaveProperty('captures');
    expect(await screen.findByText('Capture non gardée')).toBeDefined();
    expect(screen.getByText('La dépense est enregistrée sans elle.')).toBeDefined();
  });
});
