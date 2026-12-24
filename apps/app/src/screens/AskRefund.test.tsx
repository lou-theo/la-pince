import { groupResponseSchema } from '@la-pince/core';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change, json } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';
import { cutNetwork, restoreNetwork } from '../testing/network.ts';

// « Demander » under each name of « Me doivent », on my page. Tests run at UTC-10, on the 10th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const euros = (amount: string) => `${amount}\u00a0€`;
/** A dinner of 60,00 € Bruno paid for the three: Alice and Chloé owe him 20,00 € each. */
const dinner = change({
  id: 'op-dinner',
  date: '2026-12-08',
  title: 'Dîner',
  payer: 'm2',
  lines: [
    ['m1', 2_000],
    ['m2', 2_000],
    ['m3', 2_000],
  ],
});
let tests = 0;
type Options = NonNullable<Parameters<typeof openAsBruno>[2]>;
const open = (options: Options = {}, path = '/moi') =>
  openAsBruno(`demo-token-of-the-refund-asks-${String((tests += 1))}`.padEnd(40, '0'), path, {
    withoutShopping: true,
    notified: ['m1', 'm2', 'm3'],
    ...options,
    more: [dinner, ...(options.more ?? [])],
  });

const owesMe = () => within(screen.getByRole('region', { name: 'Me doivent' }));
const lineOf = (name: string) => {
  const line = owesMe().getByText(name).closest('li');
  if (line === null) {
    throw new Error(`no line of ${name}`);
  }
  return within(line);
};
const ask = (name: string) => screen.getByRole('button', { name: `Demander à ${name} de me rembourser` });
const greyed = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
/** The requests about refund requests, `down` failing them while `lost` says so. */
const watched = (lost: () => boolean = () => false) => {
  const asked: string[] = [];
  return {
    asked,
    down: (url: string, init?: RequestInit) => {
      if (!url.includes('/refund-requests')) {
        return false;
      }
      asked.push(init?.method ?? 'GET');
      return lost();
    },
  };
};

describe('« Demander », in « Me doivent »', () => {
  it('asks one debtor, then says it went today, the other still to ask; « C’est payé » stays one touch', async () => {
    const { user, refundRequested } = await open();
    await user.click(await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' }));
    await waitFor(() => {
      expect(lineOf('Alice').getByText("Demandé aujourd'hui")).toBeDefined();
    });
    expect([...refundRequested]).toStrictEqual(['m2>m1']);
    expect(greyed(ask('Chloé'))).toBe(false);
    expect(lineOf('Alice').getByRole('button', { name: `C'est payé : Alice doit ${euros('20,00')} à Bruno (moi)` })).toBeDefined();
  });

  it('keeps the focus on « C’est payé » when « Demander » arrives beside it', async () => {
    let lost = true;
    const { asked, down } = watched(() => lost);
    await open({ down });
    const pay = await screen.findByRole('button', { name: `C'est payé : Alice doit ${euros('20,00')} à Bruno (moi)` });
    await waitFor(() => {
      expect(asked).toStrictEqual(['GET']);
    });
    pay.focus();
    lost = false;
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' });
    expect(document.activeElement).toBe(pay);
  });

  it('says from the opening a request gone today, and a debtor without notifications, with nothing to touch', async () => {
    const { asked, down } = watched();
    const opened = await open({ notified: ['m1', 'm2'], down });
    await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' });
    expect(lineOf('Chloé').getByText('Pas de notifications')).toBeDefined();
    expect(lineOf('Chloé').queryByRole('button', { name: /^Demander/ })).toBeNull();

    // Asked from another phone of mine meanwhile, said when the app comes back to the foreground.
    opened.refundRequested.add('m2>m1');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => {
      expect(lineOf('Alice').getByText("Demandé aujourd'hui")).toBeDefined();
    });
    expect(asked).toStrictEqual(['GET', 'GET']);
  });

  it('offers to ask again the next day, without a date', async () => {
    const { user, refundRequested } = await open();
    await user.click(await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' }));
    await waitFor(() => {
      expect(lineOf('Alice').getByText("Demandé aujourd'hui")).toBeDefined();
    });
    // Past midnight UTC: the server counts a new day.
    vi.setSystemTime(new Date('2026-12-11T00:30:00Z'));
    refundRequested.clear();
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' })).toBeDefined();
    expect(owesMe().queryByText(/aujourd'hui|déc/)).toBeNull();
  });

  it('reads the group again without a message when the debtor no longer owes me', async () => {
    const opened = await open();
    const button = await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' });
    // Alice paid me back from another phone, not read here yet.
    opened.changes.push(change({ id: 'op-paid', date: '2026-12-10', kind: 'reimbursement', payer: 'm1', lines: [['m2', 2_000]] }));
    await opened.user.click(button);
    await waitFor(() => {
      expect(owesMe().queryByText('Alice')).toBeNull();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(opened.refundRequested.size).toBe(0);
    expect(ask('Chloé')).toBeDefined();
  });

  it('sends one request for a double touch, and reads again only once it is answered', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { asked, down } = watched();
    const opened = await open({ down, hold: held });
    const button = await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' });
    await opened.user.click(button);
    await opened.user.click(button);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(asked).toStrictEqual(['GET', 'POST']);
    release();
    await waitFor(() => {
      expect(lineOf('Alice').getByText("Demandé aujourd'hui")).toBeDefined();
    });
    await waitFor(() => {
      expect(asked).toStrictEqual(['GET', 'POST', 'GET']);
    });
    expect([...opened.refundRequested]).toStrictEqual(['m2>m1']);
  });

  it('offers to try again a request not confirmed', async () => {
    let unavailable = true;
    const { user, refundRequested } = await open({
      answer: (url) =>
        unavailable && url.endsWith('/refund-requests') ? Promise.resolve(json({ error: 'notifications_unavailable' }, 503)) : undefined,
    });
    await user.click(await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' }));
    const retry = await screen.findByRole('button', { name: 'Demande à Alice non confirmée : réessayer' });
    expect(retry.textContent).toBe('Réessayer');
    unavailable = false;
    await user.click(retry);
    await waitFor(() => {
      expect(lineOf('Alice').getByText("Demandé aujourd'hui")).toBeDefined();
    });
    expect([...refundRequested]).toStrictEqual(['m2>m1']);
  });

  it('greys « Demander » offline, and asks nothing', async () => {
    const { asked, down } = watched();
    const { user } = await open({ down });
    const button = await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' });
    cutNetwork();
    await waitFor(() => {
      expect(greyed(button)).toBe(true);
    });
    await user.click(button);
    expect(asked).toStrictEqual(['GET']);
    restoreNetwork();
    await waitFor(() => {
      expect(greyed(ask('Alice'))).toBe(false);
    });
  });

  it('keeps where the others stand once a debtor is paid, offline too', async () => {
    const { user } = await open();
    await screen.findByRole('button', { name: 'Demander à Alice de me rembourser' });
    cutNetwork();
    await user.click(lineOf('Alice').getByRole('button', { name: /^C'est payé/ }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Demander à Alice de me rembourser' })).toBeNull();
    });
    expect(greyed(ask('Chloé'))).toBe(true);
    restoreNetwork();
  });

  it('offers nothing on an instance without notifications', async () => {
    const { asked, down } = watched();
    await openAsBruno('demo-token-of-the-refund-asks-disabled-000', '/moi', { withoutShopping: true, more: [dinner], down });
    await waitFor(() => {
      expect(asked).toStrictEqual(['GET']);
    });
    expect(owesMe().getByText('Alice')).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Demander/ })).toBeNull();
    expect(screen.queryByText(/Pas de notifications|aujourd'hui/)).toBeNull();
  });
});

describe('a touched refund request', () => {
  /** Alice, whom Bruno owes 20,00 €, with PayPal.Me. */
  const withMethods = groupResponseSchema.parse({
    ...testGroup,
    members: [{ id: 'm1', name: 'Alice', paymentMethods: [{ type: 'paypal', via: 'paypalMe', name: 'alice-demo' }] }, ...testGroup.members.slice(1)],
  });

  it('opens my page on the sheet to pay the creditor, and leaves its address once closed', async () => {
    const { user, location } = await openAsBruno('demo-token-of-the-refund-asked-0000000000', '/moi?rembourser=m1', { group: withMethods });
    const sheet = within(await screen.findByRole('dialog', { name: 'Rembourser Alice' }));
    expect(sheet.getByText('Je dois').parentElement?.textContent).toBe(`Je dois${euros('20,00')}`);
    expect(sheet.getByRole('button', { name: "C'est payé" })).toBeDefined();
    await user.click(sheet.getByRole('button', { name: 'Fermer' }));
    await waitFor(() => {
      expect(location.history.at(-1)).toBe('/g/demo-token-of-the-refund-asked-0000000000/moi');
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waits for the payment methods the copy of the phone does not know yet, until the group is read again', async () => {
    const token = 'demo-token-of-the-refund-asked-2222222222';
    let known = false;
    const { location } = await openAsBruno(token, '/moi?rembourser=m1', {
      group: withMethods,
      answer: (url) => (!known && url === `/api/groups/${token}` ? Promise.resolve(json(testGroup)) : undefined),
    });
    expect(screen.getByRole('region', { name: 'Mes remboursements à faire' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    known = true;
    vi.setSystemTime(new Date('2026-12-10T20:01:00Z'));
    restoreNetwork();
    expect(await screen.findByRole('dialog', { name: 'Rembourser Alice' })).toBeDefined();
    expect(location.history.at(-1)).toBe(`/g/${token}/moi?rembourser=m1`);
  });

  it('leaves the address of a creditor without methods once the group is read again', async () => {
    const { location } = await openAsBruno('demo-token-of-the-refund-asked-3333333333', '/moi?rembourser=m1');
    expect(screen.queryByRole('dialog')).toBeNull();
    vi.setSystemTime(new Date('2026-12-10T20:01:00Z'));
    restoreNetwork();
    await waitFor(() => {
      expect(location.history.at(-1)).toBe('/g/demo-token-of-the-refund-asked-3333333333/moi');
    });
  });

  it('opens my page alone when I no longer owe the creditor, and leaves the address once the group is read again', async () => {
    const { location } = await openAsBruno('demo-token-of-the-refund-asked-1111111111', '/moi?rembourser=m3', { group: withMethods });
    expect(screen.getByRole('region', { name: 'Mes remboursements à faire' })).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    // A read a minute later: the time of the tests stands still otherwise.
    vi.setSystemTime(new Date('2026-12-10T20:01:00Z'));
    restoreNetwork();
    await waitFor(() => {
      expect(location.history.at(-1)).toBe('/g/demo-token-of-the-refund-asked-1111111111/moi');
    });
  });
});
