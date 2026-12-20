import { groupResponseSchema, type Operation, operationBatchSchema } from '@la-pince/core';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { change, type FakeServer, fakeServer } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-pay-sheet-tests-0123456';
const euros = (amount: string) => `${amount}\u00a0€`;
const IBAN = 'FR7630006000011234567890189';

/** Alice, whom Bruno owes 20,00 € and Chloé 15,00 €, with PayPal.Me first, then Wero and a bank transfer. */
const withMethods = groupResponseSchema.parse({
  ...testGroup,
  members: [
    {
      id: 'm1',
      name: 'Alice',
      paymentMethods: [
        { type: 'paypal', via: 'paypalMe', name: 'alice-demo' },
        { type: 'wero', phone: '06 98 76 54 32' },
        { type: 'bankTransfer', holder: 'Alice Démo', iban: IBAN, bic: 'AGRIFRPP' },
      ],
    },
    { id: 'm2', name: 'Bruno' },
    { id: 'm3', name: 'Chloé' },
  ],
});

const openLine = (name: string | RegExp) => screen.getByRole('button', { name });
const sheet = () => screen.getByRole('dialog', { name: 'Rembourser Alice' });
const myLine = `Rembourser Alice, ${euros('20,00')}, PayPal, Wero, Virement`;

function clipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', { value: writeText === undefined ? undefined : { writeText }, configurable: true });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
});

describe('my line to pay, on the transfers', () => {
  it("shows the creditor's badges under my line only, and opens « Rembourser Alice » from it", async () => {
    const { user } = await openAsBruno(token, '/soldes/remboursements', { group: withMethods });
    const line = openLine(myLine);
    // Three marks, hidden from a screen reader, which reads the methods in the line's name.
    expect(line.querySelectorAll('[aria-hidden="true"] > span')).toHaveLength(3);
    expect(line.textContent).toBe(`à Alice${euros('20,00')}`);
    // « C'est payé » is a button of its own beside the line, not inside it.
    expect(line.contains(screen.getByRole('button', { name: `C'est payé : Je dois ${euros('20,00')} à Alice` }))).toBe(false);
    // Chloé's line to Alice is not mine: neither badges nor sheet.
    expect(screen.queryAllByRole('button', { name: /^Rembourser/ })).toHaveLength(1);

    await user.click(line);
    const dialog = within(sheet());
    expect(dialog.getByText('Je dois').parentElement?.textContent).toBe(`Je dois${euros('20,00')}`);
    expect(dialog.getByText('Préféré')).toBeDefined();
    const pay = dialog.getByRole('link', { name: `Payer ${euros('20,00')} avec PayPal, dans un nouvel onglet` });
    expect(pay.getAttribute('href')).toBe('https://paypal.me/alice-demo/20.00EUR');
    expect(pay.getAttribute('rel')).toBe('noopener noreferrer');
    expect(dialog.getByRole('button', { name: 'Copier le numéro Wero' })).toBeDefined();
    expect(dialog.getByRole('button', { name: "Copier l'IBAN" })).toBeDefined();
    expect(dialog.queryByText(/FR76/)).toBeNull();

    await user.click(dialog.getByRole('button', { name: 'Fermer' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(openLine(myLine)).toBeDefined();
  });

  it('copies the amount as a bank app takes it, « 20,00 », the button saying « Copié »', async () => {
    const { user } = await openAsBruno(token, '/soldes/remboursements', { group: withMethods });
    // After user-event's setup, which puts a clipboard of its own.
    const writeText = vi.fn(() => Promise.resolve());
    clipboard(writeText);
    await user.click(openLine(myLine));
    await user.click(within(sheet()).getByRole('button', { name: 'Copier le montant' }));
    expect(writeText).toHaveBeenCalledWith('20,00');
    expect(within(sheet()).getByRole('button', { name: 'Copier le montant : Copié' }).textContent).toBe('Copié');
  });

  it('shows the amount to copy by hand when the clipboard refuses', async () => {
    const { user } = await openAsBruno(token, '/soldes/remboursements', { group: withMethods });
    clipboard(() => Promise.reject(new Error('denied')));
    await user.click(openLine(myLine));
    await user.click(within(sheet()).getByRole('button', { name: 'Copier le montant' }));
    const fallback = await within(sheet()).findByLabelText<HTMLInputElement>('Copie impossible : sélectionne le texte.');
    expect(fallback.value).toBe('20,00');
  });

  it("records the transfer by « C'est payé » in the sheet, which closes: the line is paid, the band offers to undo it", async () => {
    const { user, batches } = await openAsBruno(token, '/soldes/remboursements', { group: withMethods });
    await user.click(openLine(myLine));
    await user.click(within(sheet()).getByRole('button', { name: "C'est payé" }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('listitem', { name: `Payé : Moi → Alice · ${euros('20,00')}` })).toBeDefined();
    expect((await screen.findByRole('status')).textContent).toBe(`Remboursement enregistréMoi → Alice · ${euros('20,00')}Annuler`);
    await waitFor(() => {
      expect(batches).toHaveLength(1);
    });
    expect(batches[0]).toMatchObject([{ entry: { kind: 'reimbursement', payer: 'm2', lines: [{ member: 'm1', amount: 2_000 }] } }]);
  });

  it('works offline, from the copy on the phone, the payment leaving once the server answers', async () => {
    let offline = false;
    const { user, batches } = await openAsBruno(token, '/soldes/remboursements', { group: withMethods, down: () => offline });
    offline = true;
    await user.click(openLine(myLine));
    expect(
      within(sheet())
        .getByRole('link', { name: /^Payer/ })
        .getAttribute('href'),
    ).toBe('https://paypal.me/alice-demo/20.00EUR');
    await user.click(within(sheet()).getByRole('button', { name: "C'est payé" }));
    expect(await screen.findByRole('status')).toBeDefined();
    expect(batches).toStrictEqual([]);
    offline = false;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(batches).toHaveLength(1);
    });
  });

  it('shows three badges, then « +2 », the line naming all five methods', async () => {
    const five = groupResponseSchema.parse({
      ...withMethods,
      members: withMethods.members.map((member) =>
        member.id === 'm1'
          ? {
              ...member,
              paymentMethods: [
                { type: 'lydia', via: 'link', url: 'https://lydia.me/alice' },
                { type: 'wero', phone: '06 98 76 54 32' },
                { type: 'revolut', via: 'revtag', revtag: 'alice' },
                { type: 'paypal', via: 'email', email: 'alice@example.org' },
                { type: 'other', name: 'Chèque', detail: 'À Alice' },
              ],
            }
          : member,
      ),
    });
    const { user } = await openAsBruno(token, '/soldes/remboursements', { group: five });
    const line = openLine(`Rembourser Alice, ${euros('20,00')}, Lydia, Wero, Revolut, PayPal, Chèque`);
    expect(line.textContent).toBe(`à Alice+2${euros('20,00')}`);
    await user.click(line);
    expect(within(sheet()).getByRole('link', { name: 'Ouvrir Lydia, dans un nouvel onglet' }).getAttribute('href')).toBe('https://lydia.me/alice');
  });

  it('keeps the line as it was for a creditor without methods: neither badges nor sheet', async () => {
    await openAsBruno(token, '/soldes/remboursements');
    expect(screen.queryByRole('button', { name: /^Rembourser/ })).toBeNull();
    expect(screen.getByRole('button', { name: `C'est payé : Je dois ${euros('20,00')} à Alice` })).toBeDefined();
  });
});

/** Alice's expense: 45,00 € of which Bruno owes her 20,00 €. */
const shopping = () =>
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
  });

/** Opens the transfers as Bruno on the first server, then serves the next one at each `switchTo()`, which the app reads at its next sync; records the batches sent. */
async function openChanging(...servers: [FakeServer, ...FakeServer[]]) {
  let at = 0;
  let server = servers[0];
  const batches: Operation[][] = [];
  const fetchFn: Fetch = (url, init) => {
    if (init?.method === 'POST' && typeof init.body === 'string') {
      batches.push(operationBatchSchema.parse(JSON.parse(init.body)).operations);
    }
    return server.fetch(url, init);
  };
  await rememberMember(token, 'm2');
  renderApp(`/g/${token}/soldes/remboursements`, fetchFn);
  await screen.findByText('Remboursements suggérés');
  return {
    user: userEvent.setup(),
    batches,
    switchTo: () => {
      at += 1;
      server = servers[at] ?? server;
      window.dispatchEvent(new Event('online'));
    },
  };
}

describe('the sheet while the group changes', () => {
  it('keeps the amount it opened with, which may be paid already, and records it: what is left shows on the line', async () => {
    const shared = shopping();
    // Alice adds a bread of 1,00 € for Bruno on another phone: he owes her 21,00 €.
    const bread = change({ id: 'op-bread', date: '2026-11-06', title: 'Pain', payer: 'm1', lines: [['m2', 100]] });
    const { user, batches, switchTo } = await openChanging(
      fakeServer({ token, group: withMethods, changes: [shared] }),
      fakeServer({ token, group: withMethods, changes: [shared, bread] }),
    );
    await user.click(openLine(myLine));
    switchTo();
    await screen.findByRole('button', { name: `C'est payé : Je dois ${euros('21,00')} à Alice` });
    const dialog = within(sheet());
    expect(dialog.getByText('Je dois').parentElement?.textContent).toBe(`Je dois${euros('20,00')}`);
    expect(dialog.getByRole('link', { name: /^Payer/ }).getAttribute('href')).toBe('https://paypal.me/alice-demo/20.00EUR');

    await user.click(dialog.getByRole('button', { name: "C'est payé" }));
    await waitFor(() => {
      expect(batches).toHaveLength(1);
    });
    expect(batches[0]).toMatchObject([{ entry: { kind: 'reimbursement', payer: 'm2', lines: [{ member: 'm1', amount: 2_000 }] } }]);
    expect(await screen.findByRole('button', { name: `Rembourser Alice, ${euros('1,00')}, PayPal, Wero, Virement` })).toBeDefined();
  });

  it('closes when the creditor removes every method, and does not open again by itself when they give one back', async () => {
    const shared = shopping();
    const { user, switchTo } = await openChanging(
      fakeServer({ token, group: withMethods, changes: [shared] }),
      fakeServer({ token, group: testGroup, changes: [shared] }),
      fakeServer({ token, group: withMethods, changes: [shared] }),
    );
    await user.click(openLine(myLine));
    switchTo();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByRole('button', { name: `C'est payé : Je dois ${euros('20,00')} à Alice` })).toBeDefined();
    // The methods come back: the line opens again, the sheet stays closed.
    switchTo();
    expect(await screen.findByRole('button', { name: myLine })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe("my line to pay, on a member's sheet", () => {
  it('opens the sheet from « Mes remboursements à faire » on my page', async () => {
    const { user } = await openAsBruno(token, '/moi', { group: withMethods });
    const mine = within(screen.getByRole('region', { name: 'Mes remboursements à faire' }));
    await user.click(mine.getByRole('button', { name: myLine }));
    expect(
      within(sheet())
        .getByRole('link', { name: /^Payer/ })
        .getAttribute('href'),
    ).toBe('https://paypal.me/alice-demo/20.00EUR');
  });

  it("shows no badges on the creditor's own sheet, whose methods follow", async () => {
    await openAsBruno(token, '/membres/m1?retour=%2Fsoldes', { group: withMethods });
    expect(screen.getByRole('button', { name: `C'est payé : Je dois ${euros('20,00')} à Alice` })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Rembourser/ })).toBeNull();
  });
});
