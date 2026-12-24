import { type Change, groupResponseSchema } from '@la-pince/core';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { change, json } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';
import { spokenText } from '../testing/text.ts';

// « Relancer » on the detail of an expense to complete. Tests run at UTC-10, on the 10th of December 2026.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T20:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const group = groupResponseSchema.parse({
  ...testGroup,
  members: [...testGroup.members, { id: 'm4', name: 'David' }, { id: 'm5', name: 'Emma' }, { id: 'm6', name: 'Farid' }],
});

let tests = 0;
/** A bar of 60,00 € Alice paid, where each of `has` has 5,00 € and the other `participants` nothing. */
const bar = (has: readonly string[], participants: readonly string[], fields: Partial<Parameters<typeof change>[0]> = {}) =>
  change({
    id: 'op-bar',
    date: '2026-12-08',
    title: 'Bar',
    author: 'm1',
    entry: { version: 3, kind: 'expense', payer: 'm1', total: 6_000, participants, lines: has.map((member) => ({ member, amount: 500 })) },
    ...fields,
  });
const all = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
type Options = NonNullable<Parameters<typeof openAsBruno>[2]>;
const open = (expense: Change, options: Options = {}) =>
  openAsBruno(`demo-token-of-the-reminders-${String((tests += 1))}`.padEnd(40, '0'), '/operations/op-bar', {
    group,
    notified: all,
    ...options,
    more: [expense],
  });
/** Back to the foreground. */
const comeBack = () => {
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};
type Opened = Awaited<ReturnType<typeof open>>;

const button = (name = 'Relancer') => screen.getByRole('button', { name });
/** What is said under the amount left, its lines joined. */
const note = () =>
  screen
    .getAllByText(/aujourd'hui|notifications|Réessaie|entre-temps/)
    .map((line) => spokenText(line).replace(/\s+/g, ' '))
    .join(', ');
const page = () => spokenText(document.body).replace(/\s+/g, ' ');
const greyed = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
/** The requests about reminders, `down` failing them while `lost` says so. */
const watched = (lost: () => boolean = () => false) => {
  const asked: string[] = [];
  return {
    asked,
    down: (url: string, init?: RequestInit) => {
      if (!url.includes('/reminders')) {
        return false;
      }
      asked.push(init?.method ?? 'GET');
      return lost();
    },
  };
};
/** The expense as another phone wrote it, on the server and not read here yet. */
const elsewhere = ({ changes }: Opened, has: readonly string[], participants: readonly string[], fields: Parameters<typeof bar>[2] = {}) => {
  const first = changes.find((one) => one.id === 'op-bar');
  changes.push(bar(has, participants, { ...fields, ...(first && { createdSeq: first.createdSeq }) }));
};

describe('« Relancer »', () => {
  it('counts more than two missing, reminds those it can, and says it', async () => {
    const { user, reminded } = await open(bar(['m1', 'm2'], all), { notified: ['m1', 'm2', 'm3', 'm4'] });
    expect(page()).toContain('Reste à attribuer50,00 €Il manque 4 personnes.');
    await waitFor(() => {
      expect(note()).toBe("2 n'ont pas activé les notifications");
    });
    await user.click(button());
    await waitFor(() => {
      expect(note()).toBe("2 relancées aujourd'hui, 2 sans notifications");
    });
    expect(greyed(button('Relancé'))).toBe(true);
    expect([...reminded]).toStrictEqual(['m3', 'm4']);
  });

  it('leaves me out, missing too', async () => {
    const { user, reminded } = await open(bar(['m1'], ['m1', 'm2', 'm3', 'm4']));
    expect(page()).toContain('Il manque 3 personnes, dont moi.');
    await user.click(button());
    await waitFor(() => {
      expect(note()).toBe("2 relancées aujourd'hui");
    });
    expect([...reminded]).toStrictEqual(['m3', 'm4']);
  });

  it('names one or two missing, and gives them no gender', async () => {
    const { user } = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']));
    expect(page()).toContain('Il manque Chloé.');
    await user.click(button());
    await waitFor(() => {
      expect(note()).toBe("Rappel envoyé aujourd'hui");
    });
  });

  it('says from the opening that they were already reminded, for another expense maybe, without refusing the touch', async () => {
    const { asked, down } = watched();
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3', 'm4', 'm5']), { down });
    await waitFor(() => {
      expect(asked).toStrictEqual(['GET']);
    });
    ['m3', 'm4', 'm5'].forEach((member) => opened.reminded.add(member));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => {
      expect(note()).toBe("3 déjà relancées aujourd'hui");
    });
    expect(greyed(button())).toBe(false);
    await opened.user.click(button());
    expect(await screen.findByRole('button', { name: 'Relancé' })).toBeDefined();
    expect(note()).toBe("3 déjà relancées aujourd'hui");
  });

  it('offers itself again once someone else misses something', async () => {
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']));
    await opened.user.click(button());
    await screen.findByRole('button', { name: 'Relancé' });
    elsewhere(opened, ['m1', 'm2'], ['m1', 'm2', 'm3', 'm4']);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(note()).toBe("1 rappel déjà envoyé aujourd'hui");
    });
    expect(greyed(button())).toBe(false);
    await opened.user.click(button());
    await waitFor(() => {
      expect([...opened.reminded]).toStrictEqual(['m3', 'm4']);
    });
  });

  it('gives way to the name of who has no notifications when nobody else can be reminded', async () => {
    await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), { notified: ['m1'] });
    await waitFor(() => {
      expect(note()).toBe("Chloé n'a pas activé les notifications : à prévenir autrement.");
    });
    expect(screen.queryByRole('button', { name: 'Relancer' })).toBeNull();
  });

  it('sends one request for a double touch', async () => {
    const { asked, down } = watched();
    await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), { down });
    act(() => {
      button().click();
      button().click();
    });
    expect(greyed(button())).toBe(true);
    await screen.findByRole('button', { name: 'Relancé' });
    expect(asked.filter((method) => method === 'POST')).toHaveLength(1);
  });

  it('says a reminder may not have left, and sends it at the next touch', async () => {
    let lost = true;
    const { user, reminded } = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), { down: watched(() => lost).down });
    await user.click(button());
    await waitFor(() => {
      expect(note()).toBe('Envoi du rappel non confirmé. Réessaie.');
    });
    expect(greyed(button())).toBe(false);
    lost = false;
    await user.click(button());
    await waitFor(() => {
      expect(note()).toBe("Rappel envoyé aujourd'hui");
    });
    expect([...reminded]).toStrictEqual(['m3']);
  });

  it('says the instance could not send, until a read tells where they stand', async () => {
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), {
      answer: (url) => (url.endsWith('/reminders') ? Promise.resolve(json({ error: 'notifications_unavailable' }, 503)) : undefined),
    });
    await opened.user.click(button());
    await waitFor(() => {
      expect(note()).toBe('Envoi du rappel non confirmé. Réessaie.');
    });
    opened.reminded.add('m3');
    comeBack();
    await waitFor(() => {
      expect(note()).toBe("Rappel déjà envoyé aujourd'hui");
    });
  });

  it('keeps telling a failure while someone is left to remind', async () => {
    let reads = 0;
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), {
      answer: (url) => {
        if (url.includes('/reminders?')) {
          reads += 1;
        }
        return url.endsWith('/reminders') ? Promise.resolve(json({}, 500)) : undefined;
      },
    });
    await opened.user.click(button());
    await waitFor(() => {
      expect(note()).toBe('Envoi du rappel non confirmé. Réessaie.');
    });
    const before = reads;
    comeBack();
    await waitFor(() => {
      expect(reads).toBe(before + 1);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(note()).toBe('Envoi du rappel non confirmé. Réessaie.');
  });

  it('says nothing the day after while it cannot read where they stand', async () => {
    let unread = false;
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), {
      answer: (url) => (unread && url.includes('/reminders?') ? Promise.resolve(json({}, 500)) : undefined),
    });
    opened.reminded.add('m3');
    comeBack();
    await waitFor(() => {
      expect(note()).toBe("Rappel déjà envoyé aujourd'hui");
    });
    unread = true;
    vi.setSystemTime(new Date('2026-12-11T20:00:00Z'));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(page()).not.toContain("aujourd'hui");
    });
    expect(greyed(button())).toBe(false);
  });

  it('says the expense changed when it cannot read it again', async () => {
    let unread = false;
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), {
      answer: (url) =>
        url.endsWith('/reminders')
          ? Promise.resolve(json({ error: 'operation_not_waiting' }, 409))
          : unread && !url.includes('/reminders')
            ? Promise.resolve(json({}, 500))
            : undefined,
    });
    unread = true;
    await opened.user.click(button());
    await waitFor(() => {
      expect(note()).toBe('La dépense a changé entre-temps.');
    });
  });

  it('is « Relancer » again the day after, reminded by someone else since', async () => {
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']));
    await opened.user.click(button());
    await screen.findByRole('button', { name: 'Relancé' });
    vi.setSystemTime(new Date('2026-12-11T20:00:00Z'));
    comeBack();
    await waitFor(() => {
      expect(note()).toBe("Rappel déjà envoyé aujourd'hui");
    });
    expect(greyed(button())).toBe(false);
  });

  it('never says of someone what was read of another', async () => {
    let unread = false;
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), {
      notified: ['m4'],
      answer: (url) => (unread && url.includes('/reminders?') ? Promise.resolve(json({}, 500)) : undefined),
    });
    await waitFor(() => {
      expect(note()).toContain('Chloé');
    });
    unread = true;
    elsewhere(opened, ['m1', 'm2', 'm3'], ['m1', 'm2', 'm3', 'm4']);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(page()).toContain('Il manque David.');
    });
    expect(page()).not.toContain('pas activé');
    expect(greyed(button())).toBe(false);
  });

  it('shows who was reminded when the server waits for someone else than this phone says', async () => {
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']));
    elsewhere(opened, ['m1', 'm2', 'm3'], ['m1', 'm2', 'm3', 'm4']);
    await opened.user.click(button());
    await waitFor(() => {
      expect(page()).toContain('Il manque David.');
      expect(note()).toBe("Rappel déjà envoyé aujourd'hui");
    });
    expect([...opened.reminded]).toStrictEqual(['m4']);
  });

  it('reads again after my touch when those to remind changed during it', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), {
      notified: ['m3'],
      answer: (url) =>
        url.endsWith('/reminders') ? held.then(() => json({ reachable: 1, remindedToday: 1, withoutNotifications: 0, sent: 1 })) : undefined,
    });
    await opened.user.click(button());
    elsewhere(opened, ['m1', 'm2', 'm3'], ['m1', 'm2', 'm3', 'm4']);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(page()).toContain('Il manque David.');
    });
    release();
    await waitFor(() => {
      expect(note()).toBe("David n'a pas activé les notifications : à prévenir autrement.");
    });
  });

  it('needs the network, the button off without it, and never waits for it', async () => {
    const { asked, down } = watched();
    let offline = false;
    const { user } = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), { down: (url, init) => down(url, init) || offline });
    await waitFor(() => {
      expect(asked).toStrictEqual(['GET']);
    });
    offline = true;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(greyed(button())).toBe(true);
    });
    await user.click(button());
    offline = false;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => {
      expect(greyed(button())).toBe(false);
    });
    expect(asked).not.toContain('POST');
  });

  it('shows the expense as it is when someone completed it meanwhile', async () => {
    const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']));
    elsewhere(opened, [], [], {
      entry: { version: 1, kind: 'expense', payer: 'm1', total: 6_000, lines: ['m1', 'm2', 'm3'].map((member) => ({ member, weight: 1 })) },
    });
    await opened.user.click(button());
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Relanc/ })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Compléter' })).toBeNull();
    });
    expect([...opened.reminded]).toStrictEqual([]);
    // The button had the focus.
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Modifier' }));
  });
});

describe('no « Relancer »', () => {
  const absent = async (expense: Change, options: Options = {}) => {
    const { asked, down } = watched();
    await open(expense, { down, ...options });
    await screen.findByRole('link', { name: 'Compléter' });
    return asked;
  };

  it('when I alone miss something', async () => {
    expect(await absent(bar(['m1', 'm3'], ['m1', 'm2', 'm3']))).toStrictEqual([]);
    expect(screen.queryByRole('button', { name: 'Relancer' })).toBeNull();
  });

  it('when only money is left to share', async () => {
    expect(await absent(bar(['m1', 'm2', 'm3'], ['m1', 'm2', 'm3']))).toStrictEqual([]);
    expect(screen.getByRole('button', { name: 'Partager à 3' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Relancer' })).toBeNull();
  });

  it('on an instance without notifications', async () => {
    await openAsBruno('demo-token-of-the-reminders-disabled-0000', '/operations/op-bar', { group, more: [bar(['m1', 'm2'], ['m1', 'm2', 'm3'])] });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Relancer' })).toBeNull();
    });
    expect(page()).toContain('Il manque Chloé.');
  });

  it('while my answer waits to be sent, the server not knowing it', async () => {
    const hold = new Promise<void>(() => undefined);
    const { user } = await open(bar(['m1'], ['m1', 'm2', 'm3']), { hold });
    expect(button()).toBeDefined();
    await user.click(screen.getByRole('link', { name: 'Modifier' }));
    await user.type(await screen.findByRole('textbox', { name: 'Quoi' }), ' du port');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText("En attente d'envoi");
    expect(screen.queryByRole('button', { name: 'Relancer' })).toBeNull();
  });
});

it('drops the read asked before my touch, answered after it', async () => {
  let answer: () => void = () => undefined;
  const opened = await open(bar(['m1', 'm2'], ['m1', 'm2', 'm3']), {
    answer: (url) =>
      url.includes('/reminders?')
        ? new Promise((resolve) => {
            answer = () => {
              resolve(json({ reachable: 1, remindedToday: 0, withoutNotifications: 0 }));
            };
          })
        : undefined,
  });
  await opened.user.click(button());
  await screen.findByRole('button', { name: 'Relancé' });
  await act(async () => {
    answer();
    await Promise.resolve();
  });
  expect(note()).toBe("Rappel envoyé aujourd'hui");
});
