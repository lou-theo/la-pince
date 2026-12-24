import { type GroupResponse, groupResponseSchema, type MemberUpdate, memberUpdateSchema } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Fetch } from '../sync/client.ts';
import { change, fakeServer } from '../testing/fake-server.ts';
import { testGroup } from '../testing/group.ts';
import { rememberMember } from '../testing/groupDb.ts';
import { cutNetwork } from '../testing/network.ts';
import { renderApp } from '../testing/render.tsx';

const token = 'demo-token-of-the-method-tests-012345678';
const euros = (amount: string) => `${amount}\u00a0€`;
const IBAN = 'FR7630006000011234567890189';

/** The group with Alice's methods: PayPal.Me first, then Wero and a bank transfer; Chloé's PayPal.Me. */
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
    { id: 'm3', name: 'Chloé', paymentMethods: [{ type: 'paypal', via: 'paypalMe', name: 'chloe-demo' }] },
  ],
});

/**
 * Opens the group as Bruno at a path, on a fake server holding Alice's expense (Bruno owes her 20,00 €); records the changes of members sent, and
 * may hold their answer or refuse them.
 */
async function open(path: string, options: { group?: GroupResponse; hold?: Promise<void>; refuse?: boolean } = {}) {
  const server = fakeServer({
    token,
    group: options.group ?? withMethods,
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
  const fetchFn: Fetch = async (url, init) => {
    if (init?.method === 'PATCH' && url.includes('/members/') && typeof init.body === 'string') {
      sent.push(memberUpdateSchema.parse(JSON.parse(init.body)));
      await options.hold;
      if (options.refuse === true) {
        return new Response(JSON.stringify({ error: 'invalid_request' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
    }
    return server.fetch(url, init);
  };
  await rememberMember(token, 'm2');
  renderApp(`/g/${token}${path}`, fetchFn);
  await screen.findByRole('heading', { level: 1 });
  return { user: userEvent.setup(), server, sent };
}

const section = (name: RegExp | string) => screen.getByRole('region', { name });
const sheet = () => screen.getByRole('dialog');

function clipboard(writeText: ((text: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, 'clipboard', { value: writeText === undefined ? undefined : { writeText }, configurable: true });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('my payment methods', () => {
  it('says none yet, then adds Wero by its form: an error under the field once « Ajouter » is touched, then as I type', async () => {
    const { user, sent } = await open('/moi', { group: testGroup });
    const mine = section('Pour me rembourser');
    expect(within(mine).queryByRole('list')).toBeNull();
    await user.click(within(mine).getByRole('button', { name: 'Ajouter un moyen' }));
    expect(within(sheet()).getByRole('heading', { name: 'Ajouter un moyen' })).toBeDefined();
    await user.click(within(sheet()).getByRole('button', { name: 'Wero' }));

    const field = within(sheet()).getByLabelText('Mon numéro Wero');
    const add = within(sheet()).getByRole('button', { name: 'Ajouter' });
    // Greyed until something is typed, without an error.
    expect(add.getAttribute('aria-disabled')).toBe('true');
    await user.type(field, '06 12');
    expect(add.getAttribute('aria-disabled')).toBe('false');
    expect(within(sheet()).queryByText(/^Numéro trop court/)).toBeNull();
    await user.click(add);
    expect(within(sheet()).getByText('Numéro trop court : vérifie les chiffres.')).toBeDefined();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(sent).toStrictEqual([]);

    await user.type(field, ' 34 56 78');
    expect(within(sheet()).queryByText(/^Numéro trop court/)).toBeNull();
    await user.click(add);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent).toStrictEqual([{ paymentMethods: [{ type: 'wero', phone: '06 12 34 56 78' }] }]);
    const row = within(section('Pour me rembourser')).getByRole('button', { name: 'Modifier Wero' });
    expect(row.textContent).toBe('PréféréWero06 12 34 56 78');
    // « Ajouter un moyen », now the last line of the list, keeps the focus given back by the sheet.
    const lines = within(section('Pour me rembourser')).getAllByRole('listitem');
    expect(lines.map((line) => line.textContent)).toStrictEqual(['PréféréWero06 12 34 56 78', 'Ajouter un moyen']);
    expect(document.activeElement).toBe(within(section('Pour me rembourser')).getByRole('button', { name: 'Ajouter un moyen' }));
  });

  it('greys a kind already given, except « Autre », and reads the IBAN in the form: its error, then the method as the server keeps it', async () => {
    const mine = groupResponseSchema.parse({
      ...testGroup,
      members: testGroup.members.map((member) =>
        member.id === 'm2' ? { ...member, paymentMethods: [{ type: 'wero', phone: '0612345678' }] } : member,
      ),
    });
    const { user, sent } = await open('/moi', { group: mine });
    await user.click(screen.getByRole('button', { name: 'Ajouter un moyen' }));
    expect(within(sheet()).getByRole<HTMLButtonElement>('button', { name: 'Wero' }).disabled).toBe(true);
    expect(within(sheet()).getByRole<HTMLButtonElement>('button', { name: 'Autre' }).disabled).toBe(false);
    await user.click(within(sheet()).getByRole('button', { name: 'Virement' }));
    expect(within(sheet()).getByText(/^Le nom doit être exactement celui du compte : la banque de qui me paie/)).toBeDefined();
    await user.type(within(sheet()).getByLabelText('Titulaire du compte'), 'Bruno Démo');
    await user.type(within(sheet()).getByLabelText('IBAN'), 'FR76 3000 6000 0112 3456 7890 180');
    await user.click(within(sheet()).getByRole('button', { name: 'Ajouter' }));
    expect(within(sheet()).getByText('IBAN invalide : vérifie les chiffres.')).toBeDefined();
    const iban = within(sheet()).getByLabelText('IBAN');
    await user.clear(iban);
    await user.type(iban, 'fr76 3000 6000 0112 3456 7890 189');
    await user.type(within(sheet()).getByLabelText(/^BIC/), 'DEUTDEFF');
    expect(within(sheet()).getByText("Ce BIC n'est pas du pays de l'IBAN : vérifie-le.")).toBeDefined();
    await user.clear(within(sheet()).getByLabelText(/^BIC/));
    await user.click(within(sheet()).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.paymentMethods).toStrictEqual([
      { type: 'wero', phone: '0612345678' },
      { type: 'bankTransfer', holder: 'Bruno Démo', iban: IBAN },
    ]);
    // On my own sheet, the IBAN shows to read it again.
    expect(await screen.findByText('FR76 3000 6000 0112 3456 7890 189')).toBeDefined();
  });

  it('changes a method, removes one with « Annuler » in the band, and moves one by the keyboard, saying where it went', async () => {
    const mine = groupResponseSchema.parse({
      ...testGroup,
      members: testGroup.members.map((member) =>
        member.id === 'm2'
          ? {
              ...member,
              paymentMethods: [
                { type: 'wero', phone: '0612345678' },
                { type: 'other', name: 'Chèque', detail: 'À mon nom' },
              ],
            }
          : member,
      ),
    });
    const { user, sent } = await open('/moi', { group: mine });
    await user.click(screen.getByRole('button', { name: 'Modifier Chèque' }));
    const detail = within(sheet()).getByLabelText('Détail');
    await user.clear(detail);
    await user.type(detail, 'À Bruno');
    await user.click(within(sheet()).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.at(-1)?.paymentMethods?.[1]).toStrictEqual({ type: 'other', name: 'Chèque', detail: 'À Bruno' });

    // The keyboard: the handle of the second moves it first, its position said.
    const handle = screen.getByRole('button', { name: 'Déplacer Chèque, position 2 sur 2' });
    handle.focus();
    await user.keyboard('{ArrowUp}');
    await waitFor(() => {
      expect(sent.at(-1)?.paymentMethods?.map((method) => method.type)).toStrictEqual(['other', 'wero']);
    });
    expect(screen.getByText('Chèque : position 1 sur 2')).toBeDefined();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Déplacer Chèque, position 1 sur 2');
    expect(within(screen.getByRole('button', { name: 'Modifier Chèque' })).getByText('Préféré')).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Modifier Wero' }));
    await user.click(within(sheet()).getByRole('button', { name: 'Retirer ce moyen' }));
    expect(await screen.findByText('Wero retiré')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Modifier Wero' })).toBeNull();
    expect(sent.at(-1)?.paymentMethods).toStrictEqual([{ type: 'other', name: 'Chèque', detail: 'À Bruno' }]);
    await user.click(screen.getByRole('button', { name: 'Annuler le retrait de ce moyen' }));
    await waitFor(() => {
      expect(screen.queryByText('Wero retiré')).toBeNull();
    });
    expect(sent.at(-1)?.paymentMethods?.map((method) => method.type)).toStrictEqual(['other', 'wero']);
    expect(screen.getByRole('button', { name: 'Modifier Wero' })).toBeDefined();
  });

  it('moves a method by the finger: one change sent when it is let go', async () => {
    const mine = groupResponseSchema.parse({
      ...testGroup,
      members: testGroup.members.map((member) =>
        member.id === 'm2'
          ? {
              ...member,
              paymentMethods: [
                { type: 'wero', phone: '0612345678' },
                { type: 'lydia', via: 'phone', phone: '0612345678' },
                { type: 'other', name: 'Chèque', detail: 'À mon nom' },
              ],
            }
          : member,
      ),
    });
    const { sent } = await open('/moi', { group: mine });
    const lines = within(section('Pour me rembourser')).getAllByRole('listitem');
    lines.forEach((line, index) => {
      vi.spyOn(line, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 0, y: index * 60, width: 300, height: 60 }));
    });
    const handle = screen.getByRole('button', { name: 'Déplacer Wero, position 1 sur 3' });
    // happy-dom has no pointer capture.
    handle.setPointerCapture = () => undefined;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 30 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 100 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 160 });
    expect(sent).toStrictEqual([]);
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 160 });
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.paymentMethods?.map((method) => method.type)).toStrictEqual(['lydia', 'other', 'wero']);
  });

  it('sends the first and the last of the orders asked during a request, greying the other changes meanwhile, and says a refusal', async () => {
    const mine = groupResponseSchema.parse({
      ...testGroup,
      members: testGroup.members.map((member) =>
        member.id === 'm2'
          ? {
              ...member,
              paymentMethods: [
                { type: 'wero', phone: '0612345678' },
                { type: 'lydia', via: 'phone', phone: '0612345678' },
                { type: 'other', name: 'Chèque', detail: 'À mon nom' },
              ],
            }
          : member,
      ),
    });
    const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
    const { user, sent } = await open('/moi', { group: mine, hold, refuse: true });
    screen.getByRole('button', { name: 'Déplacer Chèque, position 3 sur 3' }).focus();
    await user.keyboard('{ArrowUp}');
    await user.keyboard('{ArrowUp}');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un moyen' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Modifier Wero' }).disabled).toBe(true);
    release(undefined);
    await waitFor(() => {
      expect(sent).toHaveLength(2);
    });
    expect(sent.map((update) => update.paymentMethods?.map((method) => method.type))).toStrictEqual([
      ['wero', 'other', 'lydia'],
      ['wero', 'other', 'lydia'],
    ]);
    expect(await screen.findByText('Le serveur refuse ces moyens : la liste a peut-être changé sur un autre téléphone, réessaie.')).toBeDefined();
    // Refused: the order of the group comes back.
    expect(within(section('Pour me rembourser')).getAllByRole('listitem')[2]?.textContent).toContain('Chèque');
  });

  it('puts a method removed back into the list as it is when « Annuler » is touched, a method added since kept', async () => {
    const mine = groupResponseSchema.parse({
      ...testGroup,
      members: testGroup.members.map((member) =>
        member.id === 'm2'
          ? {
              ...member,
              paymentMethods: [
                { type: 'wero', phone: '0612345678' },
                { type: 'other', name: 'Chèque', detail: 'À mon nom' },
              ],
            }
          : member,
      ),
    });
    const { user, sent } = await open('/moi', { group: mine });
    await user.click(screen.getByRole('button', { name: 'Modifier Wero' }));
    await user.click(within(sheet()).getByRole('button', { name: 'Retirer ce moyen' }));
    expect(await screen.findByText('Wero retiré')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Ajouter un moyen' }));
    await user.click(within(sheet()).getByRole('button', { name: 'Lydia' }));
    await user.type(within(sheet()).getByLabelText('Mon numéro Lydia'), '06 11 22 33 44');
    await user.click(within(sheet()).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await user.click(screen.getByRole('button', { name: 'Annuler le retrait de ce moyen' }));
    await waitFor(() => {
      expect(sent).toHaveLength(3);
    });
    expect(sent[2]?.paymentMethods?.map((method) => method.type)).toStrictEqual(['wero', 'other', 'lydia']);
  });

  it('ignores a move asked while a method is being removed, which would bring it back, by the keyboard and by the finger', async () => {
    const mine = groupResponseSchema.parse({
      ...testGroup,
      members: testGroup.members.map((member) =>
        member.id === 'm2'
          ? {
              ...member,
              paymentMethods: [
                { type: 'wero', phone: '0612345678' },
                { type: 'other', name: 'Chèque', detail: 'À mon nom' },
              ],
            }
          : member,
      ),
    });
    const { promise: hold, resolve: release } = Promise.withResolvers<undefined>();
    const { user, sent } = await open('/moi', { group: mine, hold });
    await user.click(screen.getByRole('button', { name: 'Modifier Wero' }));
    await user.click(within(sheet()).getByRole('button', { name: 'Retirer ce moyen' }));
    const handle = screen.getByRole('button', { name: 'Déplacer Chèque, position 2 sur 2' });
    handle.focus();
    await user.keyboard('{ArrowUp}');
    expect(screen.queryByText('Chèque : position 1 sur 2')).toBeNull();
    // A drag begun now, let go once the removal answered, would send the lines shown before it.
    handle.setPointerCapture = () => undefined;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 90 });
    release(undefined);
    expect(await screen.findByText('Wero retiré')).toBeDefined();
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 0 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 0 });
    expect(await screen.findByText('Wero retiré')).toBeDefined();
    expect(sent.map((update) => update.paymentMethods?.map((method) => method.type))).toStrictEqual([['other']]);
  });

  it('greys every change offline', async () => {
    await open('/moi');
    cutNetwork();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ajouter un moyen' }).disabled).toBe(true);
  });
});

describe("another member's payment methods", () => {
  it('shows how to pay them: PayPal.Me with what I owe, a copy of the Wero number, the holder, IBAN and BIC to copy', async () => {
    const { user } = await open('/membres/m1');
    // After user-event's setup, which puts a clipboard of its own.
    const writeText = vi.fn(() => Promise.resolve());
    clipboard(writeText);
    const methods = section('Pour rembourser Alice');
    const pay = within(methods).getByRole('link', { name: `Payer ${euros('20,00')} avec PayPal, dans un nouvel onglet` });
    expect(pay.getAttribute('href')).toBe('https://paypal.me/alice-demo/20.00EUR');
    expect(pay.getAttribute('target')).toBe('_blank');
    expect(pay.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(methods).getByText('Préféré')).toBeDefined();
    // The IBAN is copied, never shown to the payer, nor in the list to change.
    expect(within(methods).queryByText(/FR76/)).toBeNull();
    await user.click(within(methods).getByRole('button', { name: 'Modifier les moyens de Alice' }));
    expect(within(methods).getByText('Alice Démo')).toBeDefined();
    expect(within(methods).queryByText(/FR76/)).toBeNull();
    await user.click(within(methods).getByRole('button', { name: 'Terminé' }));

    await user.click(within(methods).getByRole('button', { name: 'Copier le numéro Wero' }));
    expect(writeText).toHaveBeenCalledWith('0698765432');
    expect(within(methods).getByRole('button', { name: 'Copier le numéro Wero : Copié' }).textContent).toBe('Copié');
    await user.click(within(methods).getByRole('button', { name: "Copier l'IBAN" }));
    expect(writeText).toHaveBeenLastCalledWith(IBAN);
    await user.click(within(methods).getByRole('button', { name: 'Copier le BIC' }));
    expect(writeText).toHaveBeenLastCalledWith('AGRIFRPP');
    await user.click(within(methods).getByRole('button', { name: 'Copier le nom du titulaire' }));
    expect(writeText).toHaveBeenLastCalledWith('Alice Démo');
  });

  it('shows the text to copy by hand, focused and selected whole, when the clipboard refuses', async () => {
    const { user } = await open('/membres/m1');
    clipboard(() => Promise.reject(new Error('denied')));
    await user.click(screen.getByRole('button', { name: 'Copier le numéro Wero' }));
    const fallback = await screen.findByLabelText<HTMLInputElement>('Copie impossible : sélectionne le texte.');
    expect(fallback.value).toBe('0698765432');
    expect(document.activeElement).toBe(fallback);
    expect([fallback.selectionStart, fallback.selectionEnd]).toStrictEqual([0, 10]);
  });

  it('copies the PayPal.Me link of a member I owe nothing, and offers « Modifier », which turns the section into the list to change', async () => {
    const { user, sent } = await open('/membres/m3');
    const methods = section('Pour rembourser Chloé');
    expect(within(methods).queryByRole('link')).toBeNull();
    expect(within(methods).getByRole('button', { name: 'Copier le lien PayPal.Me' })).toBeDefined();
    await user.click(within(methods).getByRole('button', { name: 'Modifier les moyens de Chloé' }));
    expect(document.activeElement).toBe(within(methods).getByRole('button', { name: 'Terminé' }));
    await user.click(within(methods).getByRole('button', { name: 'Modifier PayPal' }));
    expect(within(sheet()).getByLabelText('Son nom PayPal.Me')).toBeDefined();
    expect(within(sheet()).getByText('Seul PayPal.Me permet de payer Chloé avec le montant déjà rempli.')).toBeDefined();
    // A pasted link gives its name, as the server keeps it.
    await user.click(within(sheet()).getByRole('button', { name: 'E-mail' }));
    await user.type(within(sheet()).getByLabelText('Son e-mail PayPal'), 'chloe@example.org');
    await user.click(within(sheet()).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => {
      expect(sent).toStrictEqual([{ paymentMethods: [{ type: 'paypal', via: 'email', email: 'chloe@example.org' }] }]);
    });
    await user.click(within(methods).getByRole('button', { name: 'Terminé' }));
    expect(within(methods).getByRole('button', { name: "Copier l'e-mail PayPal" })).toBeDefined();
  });

  it('adds a first method on the sheet of a member who gave none, the focus on « Modifier », the last line of what the payer reads', async () => {
    const { user } = await open('/membres/m3', { group: testGroup });
    const methods = section('Pour rembourser Chloé');
    await user.click(within(methods).getByRole('button', { name: 'Ajouter un moyen' }));
    await user.click(within(sheet()).getByRole('button', { name: 'Lydia' }));
    await user.type(within(sheet()).getByLabelText('Son numéro Lydia'), '06 12 34 56 78');
    await user.click(within(sheet()).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(within(methods).getByRole('button', { name: 'Modifier les moyens de Chloé' }));
  });
});
