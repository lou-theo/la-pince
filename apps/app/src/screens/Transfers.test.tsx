import { groupResponseSchema } from '@la-pince/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';

const token = 'demo-token-of-the-transfer-tests-01234567';
const euros = (amount: string) => `${amount}\u00a0€`;
const pay = (line: string) => screen.getByRole('button', { name: `C'est payé : ${line}` });
const band = () => screen.findByRole('status');
const heads = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.getAttribute('aria-label'));

describe("“C'est payé” on the transfers", () => {
  it('records the transfer at once, keeps its line “Payé” and the order of the cards, and offers to undo it', async () => {
    const { user, batches } = await openAsBruno(token, '/soldes/virements');
    expect(heads()).toStrictEqual([`Je dois ${euros('20,00')} au groupe.`, `Chloé, doit, ${euros('15,00')}`]);
    await user.click(pay(`Je dois ${euros('20,00')} à Alice`));

    // Bruno is settled, his card staying first with its line struck.
    expect(heads()).toStrictEqual(['Bruno (moi), à jour', `Chloé, doit, ${euros('15,00')}`]);
    expect(screen.getByRole('listitem', { name: `Payé : Moi → Alice · ${euros('20,00')}` }).textContent).toBe(`à Alice${euros('20,00')}Payé`);
    expect((await band()).textContent).toBe(`Remboursement enregistréMoi → Alice · ${euros('20,00')}Annuler`);
    await waitFor(() => {
      expect(batches).toHaveLength(1);
    });
    expect(batches[0]).toMatchObject([
      { title: 'Remboursement', author: 'm2', entry: { kind: 'reimbursement', payer: 'm2', lines: [{ member: 'm1', amount: 2_000 }] } },
    ]);

    // Another payment replaces the band; Chloé's line stays where it was.
    await user.click(pay(`Chloé doit ${euros('15,00')} à Alice`));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(`Chloé → Alice · ${euros('15,00')}`);
    });
    expect(heads()).toStrictEqual(['Bruno (moi), à jour', 'Chloé, à jour']);
    expect(screen.queryByRole('button', { name: /^C'est payé/ })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    expect(screen.getByText('Tout le monde est à jour')).toBeDefined();
  });

  it('undoes the payment: its line leaves, the transfer comes back, the deletion is sent', async () => {
    const { user, batches } = await openAsBruno(token, '/soldes/virements');
    await user.click(pay(`Je dois ${euros('20,00')} à Alice`));
    await band();
    await user.click(screen.getByRole('button', { name: 'Annuler ce remboursement' }));
    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull();
    });
    expect(screen.queryByRole('listitem', { name: /^Payé/ })).toBeNull();
    expect(heads()).toStrictEqual([`Je dois ${euros('20,00')} au groupe.`, `Chloé, doit, ${euros('15,00')}`]);
    expect(pay(`Je dois ${euros('20,00')} à Alice`)).toBeDefined();
    await waitFor(() => {
      expect(batches.flat()).toHaveLength(2);
    });
    const [added, deleted] = batches.flat();
    expect(deleted).toMatchObject({ id: added?.id, deleted: true, title: 'Remboursement', author: 'm2' });
    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    expect(screen.getByRole('link', { name: `Bruno (moi), doit, ${euros('20,00')}` })).toBeDefined();
  });

  it('records one payment for two touches while the phone saves it', async () => {
    const { user, batches } = await openAsBruno(token, '/soldes/virements');
    // Both touches land before the phone has stored the first.
    const mine = pay(`Je dois ${euros('20,00')} à Alice`);
    const chloe = pay(`Chloé doit ${euros('15,00')} à Alice`);
    fireEvent.click(mine);
    fireEvent.click(mine);
    fireEvent.click(chloe);
    expect(await screen.findByRole('status')).toBeDefined();
    await waitFor(() => {
      expect(batches.flat()).toHaveLength(1);
    });
    expect(heads()).toStrictEqual(['Bruno (moi), à jour', `Chloé, doit, ${euros('15,00')}`]);
    // Once stored, the next one goes through.
    await user.click(pay(`Chloé doit ${euros('15,00')} à Alice`));
    await waitFor(() => {
      expect(batches.flat()).toHaveLength(2);
    });
  });

  it('works without network: paid then undone, both leave in one batch when the server answers', async () => {
    let offline = false;
    const { user, batches } = await openAsBruno(token, '/soldes/virements', { down: () => offline });
    offline = true;
    await user.click(pay(`Chloé doit ${euros('15,00')} à Alice`));
    expect(heads()).toStrictEqual([`Je dois ${euros('20,00')} au groupe.`, 'Chloé, à jour']);
    await band();
    expect(screen.getByText(/^Ces soldes comptent 1 saisie non envoyée\./)).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Annuler ce remboursement' }));
    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull();
    });
    expect(heads()).toStrictEqual([`Je dois ${euros('20,00')} au groupe.`, `Chloé, doit, ${euros('15,00')}`]);
    expect(batches).toStrictEqual([]);

    offline = false;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => {
      expect(batches).toHaveLength(1);
    });
    expect(batches[0]).toMatchObject([{ entry: { payer: 'm3' } }, { deleted: true }]);
    expect(batches[0]?.[1]?.id).toBe(batches[0]?.[0]?.id);
  });

  it('forgets the band and the struck line once the screen is left, the reimbursement staying in the list', async () => {
    const { user } = await openAsBruno(token, '/soldes/virements');
    await user.click(pay(`Je dois ${euros('20,00')} à Alice`));
    await band();
    await user.click(screen.getByRole('link', { name: 'Retour aux soldes' }));
    await user.click(screen.getByRole('link', { name: /^Pour tout solder/ }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(heads()).toStrictEqual([`Chloé, doit, ${euros('15,00')}`]);
    await user.click(screen.getByRole('link', { name: 'Dépenses' }));
    expect(screen.getByRole('link', { name: /Remboursement/ }).textContent).toContain("J'ai remboursé Alice");
  });
});

describe("“C'est payé” on a member's sheet", () => {
  it('records the transfer and offers to undo it, as on the transfers', async () => {
    const { user, batches } = await openAsBruno(token, '/membres/m1?retour=%2Fsoldes');
    const owed = () => within(screen.getByRole('region', { name: 'Lui doivent' }));
    await user.click(pay(`Chloé doit ${euros('15,00')} à Alice`));
    expect(owed().getByRole('listitem', { name: `Payé : Chloé → Alice · ${euros('15,00')}` })).toBeDefined();
    expect((await band()).textContent).toContain('Remboursement enregistré');
    expect(screen.getByText(/^en positif de/).textContent).toBe(`en positif de ${euros('20,00')}`);
    await user.click(screen.getByRole('button', { name: 'Annuler ce remboursement' }));
    await waitFor(() => {
      expect(owed().queryByRole('listitem', { name: /^Payé/ })).toBeNull();
    });
    expect(screen.getByText(/^en positif de/).textContent).toBe(`en positif de ${euros('35,00')}`);
    await waitFor(() => {
      expect(batches.flat()).toHaveLength(2);
    });
  });
});

describe('transfers with guests', () => {
  // Alice is ahead by 35,00 €, Bruno owes 20,00 €, Chloé 15,00 €.
  const withGuest = (guest: string, referent: string) =>
    groupResponseSchema.parse({
      ...testGroup,
      members: testGroup.members.map((member) => (member.id === guest ? { ...member, settlesWith: referent } : member)),
    });
  const cards = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.closest('li')?.textContent);
  // The notes under the cards, whose amounts keep their non-breaking space, which `getByText` would not match.
  const notes = () => [...document.querySelectorAll('li > p')].map((note) => note.textContent);

  it('heads my card at my own balance, says what I advance for my guest, whose card follows mine, tagged', async () => {
    const { user, batches } = await openAsBruno(token, '/soldes/virements', { group: withGuest('m3', 'm2') });
    expect(heads()).toStrictEqual([`Je dois ${euros('20,00')} au groupe.`, `Chloé, invité, doit, ${euros('15,00')}`]);
    expect(cards()).toStrictEqual([
      `BJe dois${euros('20,00')}à Alice${euros('35,00')}C'est payéJ'avance aussi ${euros('15,00')} pour Chloé, qui me les rend.`,
      `CChloéinvitédoit${euros('15,00')}à moi${euros('15,00')}C'est payé`,
    ]);
    // Chloé pays me: the note leaves, my card says my debt, carried by the same line to Alice.
    await user.click(pay(`Chloé doit ${euros('15,00')} à Bruno (moi)`));
    await waitFor(() => {
      expect(batches).toHaveLength(1);
    });
    expect(heads()[0]).toBe(`Je dois ${euros('35,00')} au groupe.`);
    expect(notes()).toStrictEqual([]);
    expect(pay(`Je dois ${euros('35,00')} à Alice`)).toBeDefined();
  });

  it('tags a guest the group owes on the line of the member who reimburses them, and says it in the third person', async () => {
    await openAsBruno(token, '/soldes/virements', { group: withGuest('m1', 'm3') });
    // Chloé owes 15,00 € by herself and Alice, ahead by 35,00 €, settles with her: her only line goes to Alice, the group (me) paying her 20,00 €.
    expect(heads()).toStrictEqual([`Chloé, doit, ${euros('35,00')}`, `Je dois ${euros('20,00')} au groupe.`]);
    expect(cards()[0]).toBe(
      `CChloédoit${euros('35,00')}à Aliceinvité${euros('35,00')}C'est payéChloé doit aussi ${euros('35,00')} à Alice, que le groupe lui rend.`,
    );
  });

  it('says what I owe my guest the group owes, and what another advances for me', async () => {
    // Alice, ahead by 35,00 €, settles with me, who owe 20,00 €: my only line goes to her, Chloé paying me 15,00 €; none of it to the group.
    await openAsBruno(token, '/soldes/virements', { group: withGuest('m1', 'm2') });
    expect(heads()).toStrictEqual([`Je dois ${euros('35,00')}.`, `Chloé, doit, ${euros('15,00')}`]);
    expect(notes()).toStrictEqual([`Je dois aussi ${euros('35,00')} à Alice, que le groupe me rend.`]);
  });

  it('heads my card without « au groupe » when I settle with a member, and leaves it untagged once paid', async () => {
    const { user } = await openAsBruno(token, '/soldes/virements', { group: withGuest('m2', 'm1') });
    expect(heads()[0]).toBe(`Je dois ${euros('20,00')}.`);
    await user.click(pay(`Je dois ${euros('20,00')} à Alice`));
    await waitFor(() => {
      expect(cards()[0]).toContain('à jour');
    });
    expect(cards()[0]).toBe(`BMoià jourà Alice${euros('20,00')}Payé`);
  });

  it('heads at the sum of its lines the card of a member who owes nothing by themselves', async () => {
    // Chloé settles with Bruno, who is ahead by 5,00 € once he paid Alice 25,00 €: he owes the group 10,00 € of Chloé's 15,00 €.
    const paid = change({ id: 'op-paid', date: '2026-11-06', title: 'Remboursement', kind: 'reimbursement', payer: 'm2', lines: [['m1', 2_500]] });
    await openAsBruno(token, '/soldes/virements', { group: withGuest('m3', 'm2'), more: [paid] });
    expect(heads()[0]).toBe(`Je dois ${euros('10,00')} au groupe.`);
    expect(notes()).toStrictEqual([`J'avance aussi ${euros('15,00')} pour Chloé, qui me les rend.`]);
  });

  it('says what another advances for me, by my name', async () => {
    await openAsBruno(token, '/soldes/virements', { group: withGuest('m2', 'm3') });
    expect(notes()).toStrictEqual([`Chloé avance aussi ${euros('20,00')} pour Bruno (moi), qui les lui rend.`]);
  });
});
