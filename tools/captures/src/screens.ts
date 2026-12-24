import { captureVersion, encodeStoredCapture, readReceiptOrder } from '@la-pince/core';
import type { Locator, Page } from 'playwright';

import {
  keptCapture,
  nouillesOrder,
  pauletteBottom,
  pauletteBottomDiscounted,
  pauletteOrder,
  pauletteTop,
  receiptCapture,
  type ReceiptLine,
} from './receipt.ts';

export interface Demo {
  /** Where the app answers, with the API behind its proxy. */
  readonly appUrl: string;
  /** Link token of the demo group imported from the corpus. */
  readonly token: string;
}

export interface Screen {
  /** File name of the screenshot. */
  readonly name: string;
  /** Row label on the board. */
  readonly label: string;
  /** Brings a fresh page (nothing remembered) to the screen. Selectors avoid the interface texts, so that the screen is found in the version before. */
  readonly reach: (page: Page, demo: Demo) => Promise<void>;
  /** Takes back, after the shot, what `reach` wrote to the demo group, so that the screens after it see the group as imported. */
  readonly leave?: (demo: Demo) => Promise<void>;
}

const settle = (page: Page) => page.waitForLoadState('networkidle');

const operationLink = 'main a[href*="/operations/"]';
const balancesTab = 'nav a[href$="/soldes"]';
// The arrow of an operation opened, back to the list.
const detailBack = 'header a[href$="/"]';
const newExpenseLink = 'a[href$="/nouvelle-depense"]';
// Lines of the ranking, each opening a member's sheet, the largest balance first: under the balances' address before, at their own since.
const memberLine = 'main a[href*="membres/"]';
const transfersLink = 'main a[href$="/soldes/remboursements"]';

// The button that saves a form: in the band since the full-screen form, in the form before.
const saveButton = 'button[type="submit"]';

// The last step of an arrival on a phone, before the group.
const notificationsStep = (page: Page) => page.getByRole('heading', { name: 'Recevoir les notifications ?' });

// The blank profile, « Salut <prénom> ! », that follows the choice of a member without a photo.
const blankProfile = (page: Page) => page.getByRole('heading', { name: /^Salut .+ !$/ });

/**
 * Opens the group as the first member of the grid; the blank profile of a member without a photo (the other groups of « Mes groupes ») and, on a
 * phone, the step of the notifications are passed by their « Plus tard ».
 */
const chooseFirstMember = (page: Page, demo: Demo): Promise<void> => chooseMember(page, demo);

/** Opens the group as the member of the grid named `name` (a first name of the corpus), the first one without it, as `chooseFirstMember`. */
const chooseMember = async (page: Page, demo: Demo, name?: string): Promise<void> => {
  await page.goto(`${demo.appUrl}/g/${demo.token}`);
  const members = page.getByRole('list').getByRole('button');
  await (name === undefined ? members.first() : members.filter({ hasText: name }).first()).click();
  const group = page.locator('header a[href$="/moi"]');
  await blankProfile(page).or(notificationsStep(page)).or(group).first().waitFor();
  if (await blankProfile(page).isVisible()) {
    await page
      .locator('form')
      .filter({ has: blankProfile(page) })
      .getByRole('button', { name: 'Plus tard', exact: true })
      .click();
    await notificationsStep(page).or(group).first().waitFor();
  }
  if (await notificationsStep(page).isVisible()) {
    await page.getByRole('button', { name: 'Plus tard', exact: true }).click();
  }
  await settle(page);
};

// The form of « Ajoute-toi au groupe » and of « Salut <prénom> ! », with their field of the first name.
const arrivalForm = 'main form input[type="text"]';

/** « Ajoute-toi au groupe » by the link under the grid of « Qui es-tu ? », a first name typed. */
const openJoin = async (page: Page, demo: Demo): Promise<void> => {
  await page.goto(`${demo.appUrl}/g/${demo.token}`);
  await page.locator('main ul + button').click({ timeout: 5000 });
  await page.locator(arrivalForm).fill('Zoé');
  await settle(page);
};

/** Opens the balances, ready once a line is there: a line of the ranking, or of the balances before it. */
const openBalances = async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  await page.locator(balancesTab).click();
  await page.locator(`${memberLine}, main section ul > li`).first().waitFor();
};

/** Opens the suggested transfers: their own screen, or below the balances before it. */
const openTransfers = async (page: Page, demo: Demo): Promise<void> => {
  await openBalances(page, demo);
  if ((await page.locator(transfersLink).count()) === 0) {
    await page.locator('main section').last().scrollIntoViewIfNeeded();
    return;
  }
  await page.locator(transfersLink).click();
  // A transfer's line, under its debtor's card, which the ranking does not have.
  await page.locator('main li li').first().waitFor();
};

/**
 * Records the first suggested transfer by its button, ready once the band offering to undo it shows. The send is held, never answered: the shot
 * must not change the demo group the next screens are shot on.
 */
const payFirstTransfer = async (page: Page, demo: Demo): Promise<void> => {
  await openTransfers(page, demo);
  await page.route('**/api/groups/*/operations', () => new Promise(() => undefined));
  await page.locator('main li li button').first().click();
  await page.locator('main [role="status"]').waitFor();
};

/** Opens the reimbursement page by the first link to it of a screen: “Déclarer un autre remboursement” on the transfers, the prefilled form before. */
const openReimbursement = async (page: Page): Promise<void> => {
  await page.locator('main a[href*="/nouveau-remboursement"]').first().click();
  await page.locator('form').waitFor();
  // The grid of the side to choose, which the form before did not have; nothing to wait for there.
  await page
    .locator('form section button')
    .first()
    .waitFor({ timeout: 1000 })
    .catch(() => undefined);
};

/** Opens the sheet of the first member of the ranking (`first`) or the last one, ready once its button to declare a reimbursement is there. */
const openSheet = async (page: Page, demo: Demo, which: 'first' | 'last'): Promise<void> => {
  await openBalances(page, demo);
  await page.locator(memberLine)[which]().click();
  await page.locator('main a[href*="/nouveau-remboursement?"]').first().waitFor();
};

/**
 * Opens my page by the avatar of the band, ready once the notifications know what to show: their line, or their block before it (mounted but hidden
 * elsewhere, empty while checking).
 */
const openMe = async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  await page.locator('header a[href$="/moi"]').click();
  await page.locator('main a[href$="/moi/notifications"]').or(page.locator('main [aria-live="polite"]').locator('..')).first().waitFor();
};

// The address a phone gives the server for its notifications in these shots. Its key is no point of P-256: the Worker stops at the encryption of
// what it would send, and no request ever leaves for a push service.
const pushEndpoint = 'https://fcm.googleapis.com/fcm/send/captures-phone';

/**
 * The push service of the browser, which a headless browser cannot reach, played before the app starts: a subscription as a phone would give it, from
 * a registration of the service worker that the dev server of the shots does not have.
 */
const fakePushService = async (page: Page): Promise<void> => {
  await page.addInitScript((endpoint) => {
    const subscription = {
      endpoint,
      toJSON: () => ({ endpoint, keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) } }),
      unsubscribe: () => Promise.resolve(true),
    };
    let current: typeof subscription | null = null;
    const registration = {
      pushManager: {
        subscribe: () => Promise.resolve((current = subscription)),
        getSubscription: () => Promise.resolve(current),
      },
    } as unknown as ServiceWorkerRegistration;
    ServiceWorkerContainer.prototype.getRegistration = () => Promise.resolve(registration);
    Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', { get: () => Promise.resolve(registration) });
  }, pushEndpoint);
};

/** Opens the screen of the notifications from the line of my page, ready once it shows its switch, or what it says in its place (`ready`). */
const openNotifications =
  (ready = 'main input[role="switch"]') =>
  async (page: Page, demo: Demo): Promise<void> => {
    await openMe(page, demo);
    await page.locator('main a[href$="/moi/notifications"]').click();
    // Its line of messages, empty and hidden but always there, which my page does not have.
    await page.locator('main p[aria-live="polite"]').waitFor({ state: 'attached' });
    await page.locator(ready).first().waitFor();
    await settle(page);
  };

/** My page scrolled to its end, where « Sur ce téléphone » closes on the removal of the group from the phone. */
const openMeEnd = async (page: Page, demo: Demo): Promise<void> => {
  await openMe(page, demo);
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
};

// The line of « Sur ce téléphone », the section of the theme, which opens the sheet of the removal.
const removeEntry = 'main section:has([role="radiogroup"]) > button[aria-haspopup="dialog"]';

/** The sheet of the removal opened from my page; `queued` entries waiting in the outbox first, which refuse it. */
const openRemoval =
  (queued = 0) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await openMeEnd(page, demo);
    if (queued > 0) {
      // Entries an app cannot read: they count, as any entry waiting, without being sent to the demo group.
      await page.evaluate(
        async ({ token, count }) => {
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
          const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(`la-pince-group-${hex}`);
            request.onsuccess = () => {
              resolve(request.result);
            };
            request.onerror = () => {
              reject(request.error ?? new Error('not opened'));
            };
          });
          const store = db.transaction('outbox', 'readwrite').objectStore('outbox');
          for (let index = 0; index < count; index += 1) {
            store.add({ queued: index });
          }
          await new Promise((resolve) => {
            store.transaction.oncomplete = resolve;
          });
          db.close();
        },
        { token: demo.token, count: queued },
      );
    }
    await page.locator(removeEntry).click();
    await page.locator('dialog[open] h2').waitFor();
  };

/** Opens the tab of the group on my page, ready once its members are there. */
const openGroupTab = async (page: Page, demo: Demo): Promise<void> => {
  await openMe(page, demo);
  await page.locator('header a[href$="/moi/groupe"]').click();
  await page.locator('main li a[href*="membres/"]').first().waitFor();
};

/** Opens the sheet of the second member of the group from its tab, ready once its button to declare a reimbursement is there. */
const openSheetFromGroup = async (page: Page, demo: Demo): Promise<void> => {
  await openGroupTab(page, demo);
  await page.locator('main li a[href*="membres/"]').nth(1).click();
  await page.locator('main a[href*="/nouveau-remboursement?"]').first().waitFor();
};

/** Opens the sheet to add a member, a first name typed and never sent: the demo group stays as it is. */
const openAddMember = async (page: Page, demo: Demo): Promise<void> => {
  await openGroupTab(page, demo);
  await page.route('**/api/groups/*/members', () => new Promise(() => undefined));
  await page.locator('main li:last-child > button').click();
  await page.locator('dialog[open] input[type="text"]:not([inputmode])').fill('Zoé');
};

/** The screen of the notifications turned on, its settings shown, at the bottom when `end`; the subscription the shot saved taken back after. */
const notificationsOn = (end: boolean) => ({
  reach: async (page: Page, demo: Demo): Promise<void> => {
    await page.context().grantPermissions(['notifications'], { origin: demo.appUrl });
    await fakePushService(page);
    await openNotifications()(page, demo);
    await page.locator('main input[role="switch"]').click();
    await page.locator('main input[type="checkbox"]:not([role])').first().waitFor();
    if (end) {
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
    }
    await settle(page);
  },
  leave: async (demo: Demo): Promise<void> => {
    await fetch(`${demo.appUrl}/api/groups/${demo.token}/subscription`, { method: 'DELETE', body: JSON.stringify({ endpoint: pushEndpoint }) });
  },
});

/** Opens the sheet of the threshold of the relaunch of the refunds from the line below the tags, never sent: the demo group keeps its threshold. */
const openRefundThreshold = async (page: Page, demo: Demo): Promise<void> => {
  await openGroupTab(page, demo);
  // The line of the icon opens a sheet too: the threshold's is the last one.
  await page.locator('main button[aria-haspopup="dialog"][aria-describedby]').last().click();
  await page.locator('dialog[open] input[inputmode="decimal"]').waitFor();
};

// Payment methods the demo group does not have, by first name, all made up: an IBAN of the documentation of the banks, PayPal.Me names that end in
// « -demo ».
const DEMO_METHODS: Readonly<Record<string, readonly object[]>> = {
  Agathe: [
    { type: 'paypal', via: 'paypalMe', name: 'agathe-demo' },
    { type: 'wero', phone: '06 12 34 56 78' },
    { type: 'bankTransfer', holder: 'Agathe Démo', iban: 'FR7630006000011234567890189' },
  ],
  Gaspard: [
    { type: 'paypal', via: 'paypalMe', name: 'gaspard-demo' },
    { type: 'wero', phone: '06 98 76 54 32' },
    { type: 'bankTransfer', holder: 'Gaspard Démo', iban: 'FR7630006000011234567890189', bic: 'AGRIFRPP' },
  ],
  // Five methods: three badges under a line to pay her, then « +2 ».
  Eulalie: [
    { type: 'lydia', via: 'link', url: 'https://lydia.me/eulalie-demo' },
    { type: 'wero', phone: '06 11 22 33 44' },
    { type: 'revolut', via: 'revtag', revtag: 'eulalie-demo' },
    { type: 'paypal', via: 'email', email: 'eulalie@example.org' },
    { type: 'other', name: 'Chèque', detail: 'À l’ordre d’Eulalie Démo' },
  ],
};

/**
 * Gives members of the demo group payment methods in its reads, never written: the server's answer to the read of the group is changed on its way to
 * the app, before `then`.
 */
const withMethods =
  (then: (page: Page, demo: Demo) => Promise<void>) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await page.route(`**/api/groups/${demo.token}`, async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      const group = (await response.json()) as { members: { name: string }[] };
      const members = group.members.map((member) => {
        const methods = DEMO_METHODS[member.name];
        return methods === undefined ? member : { ...member, paymentMethods: methods };
      });
      await route.fulfill({ response, json: { ...group, members } });
    });
    await then(page, demo);
  };

// The last section of a member's sheet, under a title of its own: the payment methods, or before them the transfers.
const lastSheetSection = 'main section:has(> h3)';
// « Ajouter un moyen », the button below the methods, by its class (the selectors avoid the interface's texts).
const addMethod = 'main button[class^="_add_"]';

/** Scrolls the last section of the sheet open to the middle of the screen. */
const showMethods = async (page: Page): Promise<void> => {
  await page
    .locator(lastSheetSection)
    .last()
    .evaluate((section) => {
      section.scrollIntoView({ block: 'center' });
    });
};

/** My page, its payment methods in the middle of the screen. */
const openMyMethods = async (page: Page, demo: Demo): Promise<void> => {
  await openMe(page, demo);
  await showMethods(page);
};

/** The sheet to add a method opened from my page, on its tiles, or on the form of the tile at `tile` (0 Wero… 4 Virement). */
const openAddMethod =
  (tile?: number) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await openMe(page, demo);
    await page.locator(addMethod).click();
    await page.locator('dialog[open] h2').waitFor();
    if (tile !== undefined) {
      await page.locator('dialog[open] button:has(> span[aria-hidden="true"])').nth(tile).click();
      await page.locator('dialog[open] form').waitFor();
    }
  };

/** The form of a bank transfer, its IBAN wrong by its key: « Ajouter » shows the error, and nothing is sent. */
const wrongIban = async (page: Page, demo: Demo): Promise<void> => {
  await openAddMethod(4)(page, demo);
  const fields = page.locator('dialog[open] input');
  await fields.nth(0).fill('Agathe Démo');
  await fields.nth(1).fill('FR76 3000 6000 0112 3456 7890 180');
  await page.locator('dialog[open] button[type="submit"]').click();
  await page.locator('dialog[open] input[aria-invalid="true"]').waitFor();
};

/** The sheet of the first member of the ranking, the creditor Gaspard, with methods: as their payer reads them, or (`change`) to change them. */
const openCreditorMethods =
  (change = false) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await withMethods((p, d) => openSheet(p, d, 'first'))(page, demo);
    if (change) {
      // « Modifier », the last line of the methods of another member, by its class, a button under them in the version before.
      await page.locator('main button[class^="_lastLine_"], main button[class^="_toggle_"]').click();
    }
    await showMethods(page);
  };

/**
 * Where the requests of the creditor stand in the reads, never written: the first debtor asked today, the others to ask, whatever the phones of the
 * demo group.
 */
const withRequests =
  (then: (page: Page, demo: Demo) => Promise<void>) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await page.route(`**/api/groups/${demo.token}/refund-requests?*`, async (route) => {
      const response = await route.fetch();
      const { debtors } = (await response.json()) as { debtors: object[] };
      const states = debtors.map((debtor, index) => ({ ...debtor, requestedToday: index === 0, reachable: true }));
      await route.fulfill({ response, json: { debtors: states } });
    });
    await then(page, demo);
  };

/** « Me doivent » on Gaspard's page, a creditor of the corpus, centred, once where the requests stand is read (`withRequests`). */
const openOwedToMe = withRequests(async (page: Page, demo: Demo): Promise<void> => {
  await chooseMember(page, demo, 'Gaspard');
  await page.locator('header a[href$="/moi"]').click();
  await page.locator(lastSheetSection).first().waitFor();
  await settle(page);
  await page
    .locator(lastSheetSection)
    .first()
    .evaluate((section) => {
      section.scrollIntoView({ block: 'center' });
    });
});

/**
 * My page at the address a touched refund request of Gaspard's opens, the sheet to pay him open over it; the version before opens my page alone. The
 * creditors' methods given by the reads.
 */
const openTouchedRequest = withMethods(async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string; name: string }[] };
  const gaspard = group.members.find((member) => member.name === 'Gaspard')?.id ?? '';
  await page.goto(`${demo.appUrl}/g/${demo.token}/moi?rembourser=${gaspard}`);
  await page.locator('dialog[open] h2').or(page.locator(lastSheetSection).first()).first().waitFor();
  await settle(page);
});

/** My first line to pay, a button over the creditor's badges, by its class (the selectors avoid the interface's texts). */
const myLineToPay = 'main li li button[class^="_open_"]';

/** The sheet « Rembourser Gaspard », opened from my first line to pay on the transfers, the creditors' methods given by the reads. */
const openPaySheet = withMethods(async (page: Page, demo: Demo): Promise<void> => {
  await openTransfers(page, demo);
  await page.locator(myLineToPay).first().click();
  await page.locator('dialog[open] h2').waitFor();
});

/**
 * Makes members of the demo group settle with others in its reads, never written (`guest` → member, by first name): the server's answer to the read
 * of the group is changed on its way to the app, before `then`.
 */
const withSettlesWith =
  (pairs: Readonly<Record<string, string>>, then: (page: Page, demo: Demo) => Promise<void>) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await page.route(`**/api/groups/${demo.token}`, async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      const group = (await response.json()) as { members: { id: string; name: string }[] };
      const idOf = (name: string | undefined) => group.members.find((member) => member.name === name)?.id;
      const members = group.members.map((member) => {
        const referent = idOf(pairs[member.name]);
        return referent === undefined ? member : { ...member, settlesWith: referent };
      });
      await route.fulfill({ response, json: { ...group, members } });
    });
    await then(page, demo);
  };

/** The sheet of a member of the demo group by first name, from the group's tab, its section « Règle avec » in the middle of the screen. */
const openSettlesWith =
  (name: string) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await openGroupTab(page, demo);
    await page.locator('main li a[href*="membres/"]').filter({ hasText: name }).click();
    await page.locator('main a[href*="/nouveau-remboursement?"]').first().waitFor();
    await showMethods(page);
  };

/** The grid « Isidore règle avec », opened from the section of his sheet, by its button (the selectors avoid the interface's texts). */
const openSettlesWithSheet = async (page: Page, demo: Demo): Promise<void> => {
  await openSettlesWith('Isidore')(page, demo);
  await page.locator(lastSheetSection).last().locator('> button').click();
  await page.locator('dialog[open] [role="radiogroup"]').waitFor();
};

/** The suggested transfers from their top, where my card is. */
const openTransfersTop = async (page: Page, demo: Demo): Promise<void> => {
  await openTransfers(page, demo);
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
};

/** My page, its section « Règle avec » in the middle of the screen. */
const openMySettlesWith = async (page: Page, demo: Demo): Promise<void> => {
  await openMe(page, demo);
  await showMethods(page);
};

/** My page, on « Mes remboursements à faire », each line with the badges of its creditor. */
const openMyLinesToPay = withMethods(async (page: Page, demo: Demo): Promise<void> => {
  await openMe(page, demo);
  await page
    .locator(lastSheetSection)
    .first()
    .evaluate((section) => {
      section.scrollIntoView({ block: 'center' });
    });
});

/** The camera badge on the corner of the big avatar of a sheet. */
const photoBadge = 'main span[aria-hidden="true"] + button:has(+ input[type="file"])';

/** A picture drawn by the browser, flat quadrants (never a photo of a person), as a file to choose. */
const drawnPicture = async (page: Page): Promise<{ name: string; mimeType: string; buffer: Buffer }> => {
  // A page of its own, at one pixel per pixel: the phone's context would scale and zoom the drawing.
  const browser = page.context().browser();
  if (browser === null) {
    throw new Error('no browser to draw the picture');
  }
  const painter = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  try {
    await painter.setContent(
      '<body style="margin:0;display:grid;grid-template:1fr 1fr/1fr 1fr;width:1200px;height:800px">' +
        ['#e9a23b', '#3b82c4', '#2f6b4f', '#c2410c'].map((color) => `<div style="background:${color}"></div>`).join('') +
        '</body>',
    );
    return { name: 'motif.png', mimeType: 'image/png', buffer: await painter.screenshot() };
  } finally {
    await painter.close();
  }
};

/**
 * Changes the photo of the member of the sheet open, ready once the band offering to undo it shows. The server's answer is made up from the group
 * as it is, the photo unchanged: the shot must not change the demo group the next screens are shot on.
 */
const changePhoto = async (page: Page, demo: Demo): Promise<void> => {
  await page.route('**/api/groups/*/members/*/photo', async (route) => {
    const group = (await (await page.request.get(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string; photo?: string }[] };
    const id = /members\/([^/]+)\/photo$/.exec(route.request().url())?.[1];
    const version = group.members.find((member) => member.id === id)?.photo ?? null;
    await route.fulfill({ json: { ...group, ...(version === null ? {} : { undo: { version, previous: null } }) } });
  });
  const chooser = page.waitForEvent('filechooser');
  // Awaited below: a version without the badge fails at its click first.
  chooser.catch(() => undefined);
  await page.locator(photoBadge).click();
  const menu = page.locator('dialog[open] button:not([aria-label])').first();
  // A member with a photo: the sheet offers to choose another, first.
  if ((await menu.count()) > 0) {
    await menu.click();
  }
  await (await chooser).setFiles(await drawnPicture(page));
  await page.locator('main [role="status"] button').waitFor();
};

// Under the group's title, the pills « Me concerne » then « À compléter », and the button that opens the sheet of the filters; the sheet, in the
// band too, has groups of its own.
const filterPills = 'header > div > [role="group"] button[aria-pressed]';
const filterOpener = 'header > div > [role="group"] button[aria-haspopup="dialog"]';
// What takes their place once a filter of the sheet is set, and the cross that clears the filters, last of its line.
const filterSummary = 'header > div > div:not([role="group"]) button[aria-haspopup="dialog"]';
const clearFilters = 'header > div > div:not([role="group"]) > button:last-child';
// The grid of the members, a dialog over the sheet, and its button that applies the choice.
const memberGrid = 'dialog[open] dialog[open]';
const applyGrid = `${memberGrid} > div > button:last-child`;

/** Opens the sheet of the filters by its pill, ready once it shows. */
const openFilterSheet = async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  await page.locator(filterOpener).click();
  await page.locator('dialog[open]').waitFor();
};

/** In the sheet, opens the grid of a block of members (0 who paid, 1 who is involved) and touches some, by their place in the group. */
const pickMembers = async (page: Page, block: number, places: readonly number[]): Promise<void> => {
  // The « + » that ends the block; the grid, inside the block, has buttons of its own.
  await page.locator('dialog[open] section').nth(block).locator(':scope > ul > li:last-child > button').click();
  for (const place of places) {
    await page.locator(`${memberGrid} ul button`).nth(place).click();
  }
};

/** The filters of the mock-up set in the sheet, left open: paid by the 2nd or 6th member, involving me and the 2nd, 20 € or more. */
const fillFilterSheet = async (page: Page, demo: Demo): Promise<void> => {
  await openFilterSheet(page, demo);
  await pickMembers(page, 0, [1, 5]);
  await page.locator(applyGrid).click();
  await pickMembers(page, 1, [0, 1]);
  await page.locator(applyGrid).click();
  await page.locator('dialog[open] input[inputmode="decimal"]').first().fill('20');
};

/**
 * The sheet of the filters over the demo tags (`withTags`), the sheet of the tags opened from the line « Étiquettes » and « Rallye » chosen in it,
 * then that sheet closed (`line`), or the filters too, over the list filtered (`list`).
 */
const taggedFilters = (shown: 'choice' | 'line' | 'list', dark = false): Pick<Screen, 'reach' | 'leave'> =>
  withTags(async (page, demo) => {
    if (dark) {
      await page.emulateMedia({ colorScheme: 'dark' });
    }
    await openFilterSheet(page, demo);
    // The chevron of the line, the one opener right under a section of the sheet.
    await page.locator('dialog[open] section > button[aria-haspopup="dialog"]').click();
    const choice = page.locator('dialog[open] dialog[open]');
    await choice.waitFor();
    // The second type, « Événement ».
    await choice.locator('section').nth(1).locator('button').filter({ hasText: 'Rallye' }).click();
    await choice.locator('button[aria-pressed="true"]').waitFor();
    if (shown === 'choice') {
      return;
    }
    await choice.locator('h2 + button').click();
    await choice.waitFor({ state: 'hidden' });
    if (shown === 'list') {
      await page.locator('dialog[open] > div > button:last-child').click();
      await page.locator(filterSummary).waitFor();
    }
  });

/** The list under those filters, the sheet closed by its last button: the summary in the band, the heading over the list. */
const filteredList = async (page: Page, demo: Demo): Promise<void> => {
  await fillFilterSheet(page, demo);
  await page.locator('dialog[open] > div > button:last-child').click();
  await page.locator(filterSummary).waitFor();
};

/**
 * Two expenses of the mock-up deleted by members, the import never writing a deletion with an author: pizzas the second member paid for the first
 * three and deleted, a parking I paid (the first member) and deleted. Sent through the API under fixed ids, so that every shot lists each once;
 * left deleted, as no other screen shows them.
 */
const sendDeletedExpenses = async (demo: Demo): Promise<void> => {
  const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
  const [first, second, third] = group.members.map((member) => member.id);
  const deleted = [
    { id: 'captures-liste-pizzas', title: 'Pizzas', date: '2026-11-22', emoji: '🍕', payer: second, members: [first, second, third], by: second },
    { id: 'captures-liste-parking', title: 'Parking', date: '2026-11-21', emoji: '🅿️', payer: first, members: [first, second], by: first },
  ];
  for (const { id, title, date, emoji, payer, members, by } of deleted) {
    const operation = { id, title, date };
    const lines = members.map((member) => ({ member, amount: 1_200 }));
    await sendOperation(demo, {
      ...operation,
      emoji,
      revisionId: crypto.randomUUID(),
      author: payer,
      entry: { version: 1, kind: 'expense', payer, lines },
    });
    await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), author: by, recordedAt: `${date}T17:40:00Z`, deleted: true });
  }
};

// The setting of deletions in the sheet, after the kind: « Cachées », « Avec », « Seules ».
const deletedSetting = 'dialog[open] [role="group"]';

/**
 * The sheet of the filters with deleted operations shown (`setting`, 1 « Avec », 2 « Seules »), left open with `sheet`, else closed by its last
 * button, the deleted lines in the list.
 */
const deletedList =
  (setting: 1 | 2, { sheet = false, dark = false }: { sheet?: boolean; dark?: boolean } = {}) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await sendDeletedExpenses(demo);
    if (dark) {
      await page.emulateMedia({ colorScheme: 'dark' });
    }
    await openFilterSheet(page, demo);
    await page.locator(deletedSetting).nth(1).locator('button').nth(setting).click();
    await page.locator('main a[href$="/operations/captures-liste-pizzas"]').waitFor();
    if (!sheet) {
      await page.locator('dialog[open] > div > button:last-child').click();
      await page.locator(filterSummary).waitFor();
    }
  };

// The choices of the period in the sheet, « Dates » last, absent before them; the days of the calendar over it.
const periodChoices = ['section > span', 'section > div > span'].map((choice) => `dialog[open] ${choice} > button[aria-pressed]`).join(', ');
const calendarDays = `${memberGrid} button[data-place]`;

/**
 * Opens the calendar of the period and picks the 3rd to the 16th of the month, on a clock fixed on 29 November 2026 at noon: the demo group's
 * last weeks, whatever the day of the shot.
 */
const pickDays = async (page: Page, demo: Demo): Promise<void> => {
  await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));
  await openFilterSheet(page, demo);
  await page.locator(periodChoices).last().click({ timeout: 2000 });
  await page.locator(calendarDays).nth(2).click();
  await page.locator(calendarDays).nth(15).click();
};

/** Those days applied: the choice says them, with the cross that drops them. */
const chosenDays = async (page: Page, demo: Demo): Promise<void> => {
  await pickDays(page, demo);
  await page.locator(`${memberGrid} > div > button:last-child`).click();
  await page.locator(memberGrid).waitFor({ state: 'detached' });
  await page.locator(periodChoices).last().scrollIntoViewIfNeeded();
};

const statsTab = 'nav a[href$="/statistiques"]';
const MONTHS_BLOCK = 'Mois par mois';
const PAID_BLOCK = 'Qui a payé, pour quelle part';
// « Avec qui je partage le plus », or « Avec qui Gaspard partage le plus » for another member.
const PARTNERS_BLOCK = /^Avec qui /;
const BALANCES_BLOCK = 'Les soldes dans le temps';
const SIZES_BLOCK = 'La taille des dépenses';
const WEEKS_BLOCK = 'Les soldes, semaine par semaine';
// The button of the person shown in the band of the statistics, its grid right after it.
const statsPerson = 'header button[aria-haspopup="dialog"]:has(+ dialog)';

/**
 * Opens the statistics of the first member, ready once the chart of the months is drawn, on a clock fixed on 29 November 2026 at noon: the demo
 * group's year, whatever the day of the shot. `before` runs on the list first, to set its filters.
 */
const openStats = async (page: Page, demo: Demo, before?: () => Promise<void>): Promise<void> => {
  await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));
  await chooseFirstMember(page, demo);
  await before?.();
  await page.locator(statsTab).click({ timeout: 2000 });
  await page.locator('main section svg').first().waitFor();
};

/** The grid of the members over the statistics, opened by the button of the person shown. */
const openStatsPerson = async (page: Page, demo: Demo): Promise<void> => {
  await openStats(page, demo);
  await page.locator(statsPerson).first().click();
  await page.locator('dialog[open] ul button').first().waitFor();
};

/** A block of the statistics found by its title, whatever the blocks before it, which a version adds or takes away. */
const statsBlock = (page: Page, title: string | RegExp): Locator =>
  page.locator('main section').filter({ has: page.locator('h2', { hasText: title }) });

/** Scrolls the block of the statistics titled `title` just under the band of the screen; throws in a version without it. */
const scrollToBlock = async (page: Page, title: string | RegExp): Promise<void> => {
  const block = statsBlock(page, title);
  await block.waitFor({ timeout: 2000 });
  await block.evaluate((element) => {
    element.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -((document.querySelector('header')?.getBoundingClientRect().bottom ?? 0) + 8));
  });
};

/** Touches 27 June 2026 on the curves of the balances, by the keys: 155 days before today, the low point of the first member. */
const touchBalanceDay = async (page: Page): Promise<void> => {
  const slider = statsBlock(page, BALANCES_BLOCK).locator('[role="slider"]');
  await slider.focus({ timeout: 2000 });
  await page.keyboard.press('End');
  for (let back = 0; back < 155; back += 1) {
    await page.keyboard.press('ArrowLeft');
  }
  await page.locator('[role="slider"][aria-valuetext="27 juin 2026"]').waitFor();
  // The day stays touched; the ring of the keys' focus, which a finger never shows, goes.
  await slider.blur();
};

/** Adds `names` to the curves of the balances by the grid of « Ajouter », left open with `keepOpen`. */
const addCurves = async (page: Page, names: readonly string[], { keepOpen = false } = {}): Promise<void> => {
  await statsBlock(page, BALANCES_BLOCK).locator('button[aria-haspopup="dialog"]').click({ timeout: 2000 });
  for (const name of names) {
    await page.locator(`dialog[open] ul button[aria-label="${name}"]`).click();
  }
  if (!keepOpen) {
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    // The focus given back to « Ajouter » by the keys, which a finger never shows.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
  }
};

/** The statistics of Gaspard, a member of the demo group, the member of the mock-up. */
const openStatsOfOther = async (page: Page, demo: Demo): Promise<void> => {
  await openStatsPerson(page, demo);
  await page.locator('dialog[open] ul button[aria-label="Gaspard"]').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
};

/** Sets « Me concerne », the first pill of the list, before the statistics open. */
const openStatsFiltered = async (page: Page, demo: Demo): Promise<void> => {
  await openStats(page, demo, async () => {
    await page.locator(filterPills).first().click();
    await page.locator(`${filterPills}[aria-pressed="true"]`).waitFor();
    // Deleted operations shown in the list too, where the sheet offers them: the statistics show no tag of it.
    await page.locator(filterOpener).click();
    await page.locator('dialog[open]').waitFor();
    const settings = page.locator(deletedSetting);
    if ((await settings.count()) > 1) {
      await settings.nth(1).locator('button').nth(1).click();
    }
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
  });
};

/** Opens the form of a new expense, ready once its fields are there. */
const openNewExpense = async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  await page.locator(newExpenseLink).click();
  await page.locator('form input[inputmode="decimal"]').first().waitFor();
};

/**
 * A new expense filled from a receipt: « Remplir depuis un ticket », the button at the top of its form, chooses these invented captures, or a drawn
 * picture where nothing is to read, in the gallery it opens.
 */
const chooseCaptures = async (page: Page, demo: Demo, captures: readonly (readonly ReceiptLine[] | 'picture')[]): Promise<void> => {
  await openNewExpense(page, demo);
  const browser = page.context().browser();
  if (browser === null) {
    throw new Error('no browser to draw the captures');
  }
  const files = [];
  for (const [index, capture] of captures.entries()) {
    files.push(capture === 'picture' ? await drawnPicture(page) : await receiptCapture(browser, capture, `capture-${String(index + 1)}.png`));
  }
  const chooser = page.waitForEvent('filechooser');
  // Awaited below: a version without a way to a receipt fails at its click first.
  chooser.catch(() => undefined);
  await page.locator('form > button:first-child').click({ timeout: 2000 });
  await (await chooser).setFiles(files);
};

// The tabs of the types, in the band of a new operation: expense, reimbursement, income.
const typeTabs = 'header nav button';

/** Touches « Remboursement », the second tab of the types of a new expense; in the version before, the type before « Revenu » of the sheet of its title. */
const chooseReimbursementType = async (page: Page): Promise<void> => {
  const tabs = page.locator(typeTabs);
  if ((await tabs.count()) > 0) {
    await tabs.nth(1).click({ timeout: 2000 });
    return;
  }
  await page.locator('h1 button[aria-haspopup="dialog"]').click({ timeout: 2000 });
  await page.locator('dialog[open] ul li:nth-last-child(2) button').click({ timeout: 2000 });
};

// The band of the captures once their reading is over: no bar left.
const readBand = 'form section[aria-live="polite"]:not(:has(progress))';

/** The order of 65,18 € read on one invented capture, the expense filled by it. */
const readReceipt = async (page: Page, demo: Demo, captures: readonly (readonly ReceiptLine[])[] = [pauletteOrder]): Promise<void> => {
  await chooseCaptures(page, demo, captures);
  await page.locator(readBand).waitFor({ timeout: 60_000 });
};

/**
 * The order of 65,18 € read on one invented capture, or on two (`pauletteTop`, `pauletteBottom`), the expense filled by it, for three members: its
 * split, the dishes to assign.
 */
const receiptSplit = async (page: Page, demo: Demo, captures: readonly (readonly ReceiptLine[])[] = [pauletteOrder]): Promise<void> => {
  await readReceipt(page, demo, captures);
  for (let added = 0; added < 2; added += 1) {
    await page.locator('form ul button[aria-pressed="false"]').first().click();
  }
  await page.locator('form button[type="button"]:not([disabled])').last().click();
  await page.locator('form section[data-gap]').waitFor();
};

/** The button that opens the sheet of the separate amount at `index` of the split's list. */
const receiptItem = (page: Page, index: number) => page.locator('form fieldset > ul[aria-label] > li').nth(index).locator(':scope > button').first();

/** Gives the separate amount at `index` to the members at these places of its sheet's grid, its amount replaced by `amount` when given. */
const assignItem = async (page: Page, index: number, members: readonly number[], amount?: string): Promise<void> => {
  await receiptItem(page, index).click();
  const sheet = page.locator('dialog[open]');
  if (amount !== undefined) {
    await sheet.locator('input[inputmode="decimal"]').fill(amount);
  }
  for (const member of members) {
    await sheet.locator('ul button[aria-pressed]').nth(member).click();
  }
  await sheet.locator('button[type="submit"]').click();
  await sheet.waitFor({ state: 'detached' });
};

/** « Partager les N à M »: the dishes still without anyone given to the members checked. */
const shareTheRest = (page: Page) => page.locator('form fieldset button:not([aria-label]):not([aria-expanded])').nth(1).click();

/**
 * The order of 65,18 € read on one invented capture, its first dish given to the first member and the others shared by « Partager les 4 à 3 »,
 * saved by the form, then shown in its detail; deleted after the shot, by the id the detail's address gives.
 */
const savedReceipt = (): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      await receiptSplit(page, demo);
      await assignItem(page, 0, [0]);
      await shareTheRest(page);
      await page.locator('button[type="submit"][aria-disabled="false"]').first().click({ timeout: 2000 });
      await page.waitForURL(/\/operations\/[^/]+$/, { timeout: 10_000 });
      const id = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1) ?? '');
      written = { id, title: 'Chez Paulette Burgers', date: '2026-12-04' };
      await page.locator('article').waitFor();
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * The viewer of the captures of the order read on two captures, the second one `bottom`, opened from the band of its split on capture `rank`
 * (from 1), which the split before did not open: absent there.
 */
const openViewer = async (page: Page, demo: Demo, rank: number, before?: () => Promise<void>, bottom = pauletteBottom): Promise<void> => {
  await receiptSplit(page, demo, [pauletteTop, bottom]);
  await before?.();
  await page
    .locator('form section[data-gap] ul button')
    .nth(rank - 1)
    .click({ timeout: 2000 });
  await page.locator('dialog[open] section:not([inert]) svg[role="img"] image').waitFor({ timeout: 2000 });
  // On the capture touched, its slide in place.
  await page.waitForFunction((index) => {
    const track = document.querySelector('dialog[open] section:not([inert])')?.parentElement;
    return track !== null && track !== undefined && Math.abs(track.scrollLeft - index * track.clientWidth) < 1;
  }, rank - 1);
};

/**
 * The picker of emoji of a new expense titled « Bières », opened by its « Plus d'emoji » button, named because the tag row of the form also holds
 * buttons that open a sheet. The form before had no row of emoji: absent there; `search` is typed in its field.
 */
const openEmojiPicker = async (page: Page, demo: Demo, search?: string): Promise<void> => {
  await openNewExpense(page, demo);
  await page.locator('form input[type="text"]').first().fill('Bières');
  await page.getByRole('button', { name: "Plus d'emoji", exact: true }).click({ timeout: 2_000 });
  const sheet = page.locator('dialog[open]');
  // The sections of Unicode, which wait for the catalog: the bar under the list has its last button.
  await sheet.locator('nav button').nth(5).waitFor();
  if (search !== undefined) {
    await sheet.locator('input[type="search"]').fill(search);
  }
};

// The « Payé par » case, named by its label and value: the emoji picker's button, which also opens a sheet, has its own aria-label.
const payerCase = 'form button[aria-haspopup="dialog"][aria-labelledby]';

/**
 * A new expense of 124,00 € for four, its payer's sheet turned to several payers by the button under the grid, which the sheet before had not:
 * absent there. The second member of the grid pays 30,00 beside who I am; `amount` replaces it.
 */
const severalPayers = async (page: Page, demo: Demo, amount = '30'): Promise<void> => {
  await openNewExpense(page, demo);
  await page.locator('form input[type="text"]').first().fill('Chez Lulu');
  await page.locator('form input[inputmode="decimal"]').first().fill('124');
  const grid = page.locator('form fieldset ul button');
  for (const index of [1, 2, 3]) {
    await grid.nth(index).click();
  }
  await page.locator(payerCase).click();
  const sheet = page.locator('dialog[open]');
  await sheet.locator(':scope > div > button').last().click({ timeout: 2000 });
  await sheet.locator('ul button').nth(3).click();
  await sheet.locator('input[inputmode="decimal"]').fill(amount);
};

/**
 * Opens the split's step of a new expense of 60,00 € for four members, by the second button at the bottom of the form, which the form before the
 * two steps did not have: absent there.
 */
const openSplitStep = async (page: Page, demo: Demo): Promise<void> => {
  await openNewExpense(page, demo);
  await splitFromForm(page);
};

/** From the form of a new expense, the split's step of 60,00 € for four members. */
const splitFromForm = async (page: Page): Promise<void> => {
  await page.locator('form input[type="text"]').first().fill('Bar');
  await page.locator('form input[inputmode="decimal"]').first().fill('60,00');
  for (let added = 0; added < 3; added += 1) {
    await page.locator('form ul button[aria-pressed="false"]').first().click();
  }
  await page.locator('form button[type="button"]').last().click();
  await page.locator('[role="tablist"]').waitFor({ timeout: 2000 });
};

/** Types amounts on the first lines of the split's step. */
const typeAmounts = async (page: Page, amounts: readonly string[]): Promise<void> => {
  const lines = page.locator('form input[inputmode="decimal"]');
  for (const [index, amount] of amounts.entries()) {
    await lines.nth(index).fill(amount);
  }
};

/** Adds a new expense of 60,00 € for three once `amounts` are typed on its first lines, which asks of what they leave; the form before asked nothing. */
const askedOf = async (page: Page, demo: Demo, amounts: readonly string[]): Promise<void> => {
  await splitOf(page, demo, { title: 'Bar du port', total: '60,00', count: 3 });
  await typeAmounts(page, amounts);
  await page.locator('header button[type="submit"]').click({ timeout: 2000 });
  await page.locator('dialog[open]').waitFor({ timeout: 2000 });
};

/** The expense of `askedOf` saved by the answer that leaves the others to complete it, the last one, on its detail; deleted after the shot. */
const savedToComplete = (): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      await askedOf(page, demo, ['14,90']);
      await page.locator('dialog[open] button').last().click();
      await page.waitForURL(/\/operations\/[^/]+$/, { timeout: 10_000 });
      const id = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1) ?? '');
      written = { id, title: 'Bar du port', date: '2026-12-04' };
      await page.locator('article').waitFor();
      // Sent before the shot, so that the detail never says it waits.
      await page.getByText("En attente d'envoi").waitFor({ state: 'hidden', timeout: 10_000 });
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * From the form of a new expense, the split's step of `total` for the first `count` members, `title` typed (the restaurant of 124,00 € for four of the
 * mock-ups by default).
 */
const splitOf = async (page: Page, demo: Demo, { title = 'Chez Lulu', total = '124,00', count = 4 } = {}): Promise<void> => {
  await openNewExpense(page, demo);
  await page.locator('form input[type="text"]').first().fill(title);
  await page.locator('form input[inputmode="decimal"]').first().fill(total);
  for (let added = 1; added < count; added += 1) {
    await page.locator('form ul button[aria-pressed="false"]').first().click();
  }
  await page.locator('form button[type="button"]').last().click();
  await page.locator('[role="tablist"]').waitFor({ timeout: 2000 });
};

// The button above the lines of both tabs that opens the sheet of a separate amount, which the version before did not have: absent there.
const addItemButton = 'form [role="tabpanel"] > button';

/** Opens the sheet of a new separate amount and fills it: what it is, its amount, and the members at the given places of its grid. */
const fillItemSheet = async (
  page: Page,
  { label, amount, members, description }: { label: string; amount: string; members: readonly number[]; description?: string },
): Promise<void> => {
  await page.locator(addItemButton).click({ timeout: 2000 });
  // The label first, then the description, which the build of `--avant` lacks: it is typed only where there is one.
  const texts = page.locator('dialog[open] input[type="text"]:not([inputmode])');
  await texts.first().fill(label);
  await page.locator('dialog[open] input[inputmode="decimal"]').fill(amount);
  if (description !== undefined && (await texts.count()) > 1) {
    await texts.nth(1).fill(description);
  }
  for (const place of members) {
    await page.locator('dialog[open] ul button').nth(place).click();
  }
};

/** The restaurant of the mock-ups: a bottle of 28,00 for the first three of four, with its description, the rest to the four. */
const restoWithBottle = async (page: Page, demo: Demo): Promise<void> => {
  await splitOf(page, demo);
  await fillItemSheet(page, { label: 'Bouteille', amount: '28,00', members: [0, 1, 2], description: 'Côtes du Rhône, 75 cl' });
  await page.locator('dialog[open] button[type="submit"]').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
};

/**
 * Opens the sheet of a new separate amount, turns it to a discount by the switch above its fields, which the sheet before had not (absent there),
 * and fills it: for every member checked, as a new discount is, or for those at the given places of its grid only.
 */
const fillDiscountSheet = async (
  page: Page,
  { label, amount, members }: { label: string; amount: string; members?: readonly number[] },
): Promise<void> => {
  await page.locator(addItemButton).click({ timeout: 2000 });
  await page.locator('dialog[open] [role="group"] button').nth(1).click({ timeout: 2000 });
  await page.locator('dialog[open] input[type="text"]:not([inputmode])').first().fill(label);
  await page.locator('dialog[open] input[inputmode="decimal"]').fill(amount);
  if (members !== undefined) {
    const grid = page.locator('dialog[open] ul button');
    for (let place = 0; place < (await grid.count()); place += 1) {
      if (!members.includes(place)) {
        await grid.nth(place).click();
      }
    }
  }
};

/** The pizzas of the mock-ups: 20,00 € for four, a promo code of 15,00 € for all of them, or for the fourth alone, kept by « OK ». */
const pizzasWithDiscount = async (page: Page, demo: Demo, members?: readonly number[]): Promise<void> => {
  await splitOf(page, demo, { title: 'Pizza du lundi', total: '20,00' });
  await fillDiscountSheet(page, {
    label: members === undefined ? 'Code promo' : 'Code 15 € offerts',
    amount: '15,00',
    ...(members === undefined ? {} : { members }),
  });
  await page.locator('dialog[open] button[type="submit"]').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
};

/** The shopping of the mock-ups: 90,00 € for three, by 1, 2 and 1,5 shares typed, with a separate amount of wine for the first two when `wine` is set. */
const shoppingByShares = async (page: Page, demo: Demo, wine = false): Promise<void> => {
  await splitOf(page, demo, { title: 'Courses du week-end', total: '90,00', count: 3 });
  if (wine) {
    await fillItemSheet(page, { label: 'Vin', amount: '18,00', members: [0, 1] });
    await page.locator('dialog[open] button[type="submit"]').click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
  }
  await page.locator('[role="tab"]').nth(1).click();
  // The field between the minus and the plus, typed: an output in the version before, which cannot be filled.
  const shares = page.locator('form ul li input[inputmode="decimal"]');
  await shares.nth(1).fill('2', { timeout: 2000 });
  await shares.nth(2).fill('1,5');
};

// What a phone's Chrome says of itself: the offer to install the app comes on a phone only.
const androidChrome = 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/**
 * Makes the page an Android Chrome, before the app starts. With `window`, Chrome hands its install window, which answers « Installer » after
 * `acceptAfter` ms (never without it, the window staying open); without, Chrome hands none and the app offers its ⋮ menu.
 */
const asAndroidChrome = async (page: Page, window: boolean, acceptAfter?: number): Promise<void> => {
  await page.addInitScript(
    ({ userAgent, hand, delay }) => {
      Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => userAgent });
      if (!hand) {
        return;
      }
      addEventListener('load', () => {
        let accept = (): void => undefined;
        const userChoice = new Promise((resolve) => {
          accept = () => {
            resolve({ outcome: 'accepted', platform: 'web' });
          };
        });
        const prompt = () => {
          if (delay !== null) {
            setTimeout(accept, delay);
          }
          return Promise.resolve();
        };
        dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice }));
      });
    },
    { userAgent: androidChrome, hand: window, delay: acceptAfter ?? null },
  );
};

// The sheet of the offer, then of the guide: a modal dialog, its main button the last one but « Plus tard » on the offer.
const sheet = 'dialog[open]';

/**
 * Opens the group on a phone until the offer is over it, waiting `timeout` for a browser given 3 s to hand its window. The offer comes first, over
 * « Qui es-tu ? »; a version of the app that offers it once who I am is told gets a member chosen first.
 */
const arriveToOffer = async (page: Page, demo: Demo, timeout = 6000): Promise<void> => {
  await page.goto(`${demo.appUrl}/g/${demo.token}`);
  const offered = await page
    .locator(sheet)
    .waitFor({ timeout })
    .then(
      () => true,
      () => false,
    );
  if (!offered) {
    await page.getByRole('list').getByRole('button').first().click();
    await page.locator(sheet).waitFor({ timeout });
  }
  await settle(page);
};

/** Brings the offer over the group, at rest: still pictures show La Pince on the point, the animations stopped. */
const openOffer = async (page: Page, demo: Demo, window = true, acceptAfter?: number): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await asAndroidChrome(page, window, acceptAfter);
  await arriveToOffer(page, demo);
};

/** Opens the guide from the offer, at its step `step` (1 first) by its main button. */
const openGuide = async (page: Page, demo: Demo, window: boolean, step: number, acceptAfter?: number): Promise<void> => {
  await openOffer(page, demo, window, acceptAfter);
  await page.locator(`${sheet} button`).first().click();
  for (let at = 1; at < step; at += 1) {
    await page.locator(`${sheet} button`).last().click();
  }
  await page.locator(`${sheet} svg image`).first().waitFor();
};

// What iPhone browsers say of themselves: under iOS 26, Safari keeps `OS 18_6` and tells its generation by `Version/26` alone.
const iphones = {
  safari18: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
  safari26: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  chrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.7339.122 Mobile/15E148 Safari/604.1',
} as const;
type Iphone = keyof typeof iphones;

/** Makes the page an iPhone's browser, before the app starts. */
const asIphone = async (page: Page, browser: Iphone): Promise<void> => {
  await page.addInitScript((userAgent) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => userAgent });
  }, iphones[browser]);
};

/**
 * Opens the guide of an iPhone's browser from the offer, at rest, at its step `step` (1 first) by its main button; with `bar`, Safari 26's bar of
 * buttons chosen at its first step rather than the compact one.
 */
const openIphoneGuide = async (page: Page, demo: Demo, browser: Iphone, step: number, bar = false): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await asIphone(page, browser);
  await arriveToOffer(page, demo);
  await page.locator(`${sheet} button`).first().click();
  for (let at = 1; at < step; at += 1) {
    // The first step of Safari 26: the pictures of its bars, the bar of buttons last, whose touch leads on.
    const pictures = page.locator(`${sheet} [role="group"] button`);
    await ((await pictures.count()) > 0 && !bar ? pictures.first() : page.locator(`${sheet} button`).last()).click();
  }
  await page.locator(`${sheet} h3`).waitFor();
};

// What Android browsers other than Chrome say of themselves: Firefox installs from its own menu, Samsung Internet cannot install.
const otherAndroids = {
  firefox: 'Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0',
  samsung:
    'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
} as const;
type OtherAndroid = keyof typeof otherAndroids;

/** Makes the page an Android browser other than Chrome, before the app starts: no install window reaches the app, and a clipboard takes the link. */
const asOtherAndroid = async (page: Page, browser: OtherAndroid): Promise<void> => {
  await page.addInitScript((userAgent) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => userAgent });
    addEventListener(
      'beforeinstallprompt',
      (event) => {
        event.stopImmediatePropagation();
      },
      { capture: true },
    );
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() } });
  }, otherAndroids[browser]);
};

/**
 * Opens the guide of an Android browser other than Chrome from the offer, at rest: Firefox at its step `step` (1 first); a browser that cannot
 * install at its word with `step` 0, at the step `step` of its shortcut otherwise; with `copy`, its link copied.
 */
const openOtherAndroidGuide = async (page: Page, demo: Demo, browser: OtherAndroid, step: number, copy = false): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await asOtherAndroid(page, browser);
  await arriveToOffer(page, demo);
  await page.locator(`${sheet} button`).first().click();
  if (browser === 'samsung') {
    await page.locator(`${sheet} a[href^="intent:"]`).waitFor();
    if (copy) {
      await page.locator(`${sheet} a + div button`).click();
    }
    if (step > 0) {
      await page.locator(`${sheet} button`).last().click();
    }
  }
  for (let at = 1; at < step; at += 1) {
    await page.locator(`${sheet} button`).last().click();
  }
  await page.locator(`${sheet} h3`).waitFor();
};

// Instagram's browser on Android: a browser built into an app, which cannot install it.
const instagram =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.102 Mobile Safari/537.36 Instagram 356.0.0.41.101 Android (34/14; 420dpi)';

/** Opens the group in Instagram's browser, at rest, ready once the list is there; with `copy`, the link copied from the banner. */
const openInApp = async (page: Page, demo: Demo, copy = false): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript((userAgent) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => userAgent });
  }, instagram);
  await chooseFirstMember(page, demo);
  await page.locator(operationLink).first().waitFor();
  if (copy) {
    await page.locator('main aside button').first().click();
    await page.locator('main aside input, main aside button[class*="copied"]').first().waitFor();
  }
};

/** Makes the page an Android Chrome whose offer was already made: the entries that start the guide again, without the offer over them. */
const asAndroidChromeOffered = async (page: Page): Promise<void> => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('la-pince:install-offered', new Date().toISOString());
  });
  await asAndroidChrome(page, true);
};

/** Sends one revision to the demo group through the API; a revision the server does not write fails with its reason. */
const sendOperation = async (demo: Demo, operation: object): Promise<void> => {
  const response = await fetch(`${demo.appUrl}/api/groups/${demo.token}/operations`, {
    method: 'POST',
    body: JSON.stringify({ operations: [operation] }),
  });
  const answer = (await response.json()) as { results?: { status: string; reason?: string }[] };
  const [result] = answer.results ?? [];
  if (result?.status !== 'written') {
    throw new Error(`revision not written: ${result?.reason ?? result?.status ?? String(response.status)}`);
  }
};

/**
 * An expense in version 2, sent through the API so that the shot holds this entry whatever the form writes, under a new id at each shot, its detail
 * (or `then`) reached, and deleted after the shot. Shares with decimals and two separate amounts, one without a label, between the first three members, the
 * second paying, with the first, who I am, as a co-payer of 30,00 € when `coPayer` is set. Added by the second member, then saved again by the first a
 * day later, each revision with the time its phone recorded it. The version before refuses it: its screen is absent.
 */
const versionTwoExpense = ({ then, coPayer = false }: { then?: (page: Page) => Promise<void>; coPayer?: boolean } = {}): Pick<
  Screen,
  'reach' | 'leave'
> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second, third] = group.members.map((member) => member.id);
      const operation = { id: `captures-v2-${crypto.randomUUID()}`, title: 'Dîner du samedi', date: '2026-11-21' };
      const entry = {
        version: 2,
        kind: 'expense',
        payer: second,
        ...(coPayer ? { coPayers: [{ member: first, amount: 3_000 }] } : {}),
        total: 9_001,
        lines: [
          { member: first, weightHundredths: 150 },
          { member: second, weightHundredths: 100 },
          { member: third, weightHundredths: 100 },
        ],
        items: [
          { label: 'Vin', amount: 2_400, members: [first, third] },
          { amount: 600, members: [first, second, third] },
        ],
      };
      await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), author: second, recordedAt: '2026-11-21T22:12:00Z', entry });
      written = operation;
      await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), author: first, recordedAt: '2026-11-22T17:30:00Z', entry });
      await chooseFirstMember(page, demo);
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}`);
      await page.locator('article').waitFor();
      await then?.(page);
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * An operation sent through the API by one of the first three members of the demo group (`build` gets their ids, who I am first), its detail
 * reached, and deleted after the shot.
 */
const sentDetail = (
  prefix: string,
  build: (members: readonly string[]) => { title: string; date: string; author: string | undefined; recordedAt: string; entry: object },
): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const { title, date, author, recordedAt, entry } = build(group.members.map((member) => member.id));
      const operation = { id: `captures-${prefix}-${crypto.randomUUID()}`, title, date };
      await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), author, recordedAt, entry });
      written = operation;
      await chooseFirstMember(page, demo);
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}`);
      await page.locator('article').waitFor();
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/** A reimbursement of the third member to the first, who I am, added by the third. */
const reimbursementDetail = (): Pick<Screen, 'reach' | 'leave'> =>
  sentDetail('r', ([first, , third]) => ({
    title: 'Remboursement du dîner',
    date: '2026-11-23',
    author: third,
    recordedAt: '2026-11-23T08:05:00Z',
    entry: { version: 1, kind: 'reimbursement', payer: third, lines: [{ member: first, amount: 3_114 }] },
  }));

/**
 * A chalet of 120,00 € for the first three members paid by the second, and 40,00 € of it given back to him, sent through the API under new ids at
 * each shot and deleted after it: the detail of the income, the list, the list narrowed to the incomes, the detail of the income once the chalet is
 * deleted, or what asks to delete the chalet; the detail of the chalet with that income (`refunded`), with a second one of 20,00 € (`several`), or with
 * none and its sheet open on all of it (`all`) or on 40,00 € of it (`part`); the form of the income (`modify`), or that of another one, titled like the chalet, before (`offers`) and after it is
 * chosen (`chosen`), or while another expense is looked for (`search`). The server of `--avant` from before the incomes refuses it: the shot is then absent.
 */
const refundedExpense = (
  target: 'detail' | 'list' | 'filter' | 'deleted' | 'delete' | 'modify' | 'offers' | 'chosen' | 'search' | 'refunded' | 'several' | 'all' | 'part',
): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string }[] = [];
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second, third] = group.members.map((member) => member.id);
      const lines = [first, second, third].map((member) => ({ member, weight: 1 }));
      const chalet = { id: `captures-chalet-${crypto.randomUUID()}`, title: 'Chalet', date: '2026-12-08' };
      const refund = { id: `captures-revenu-${crypto.randomUUID()}`, title: 'Geste commercial', date: '2026-12-08' };
      const by = (recordedAt: string) => ({ revisionId: crypto.randomUUID(), author: second, recordedAt });
      const entry = (kind: string, total: number) => ({ version: 1, kind, payer: second, total, lines });
      await sendOperation(demo, { ...chalet, ...by('2026-12-08T09:00:00Z'), entry: entry('expense', 12_000) });
      written = [chalet];
      if (target !== 'all' && target !== 'part') {
        await sendOperation(demo, { ...refund, ...by('2026-12-08T18:10:00Z'), refundOf: chalet.id, entry: entry('income', 4_000) });
        written = [refund, chalet];
      }
      if (target === 'several') {
        const deposit = { id: `captures-revenu-${crypto.randomUUID()}`, title: 'Caution', date: '2026-12-15' };
        await sendOperation(demo, { ...deposit, ...by('2026-12-15T18:10:00Z'), refundOf: chalet.id, entry: entry('income', 2_000) });
        written = [deposit, ...written];
      }
      if (target === 'deleted') {
        await sendOperation(demo, { ...chalet, ...by('2026-12-09T07:30:00Z'), deleted: true });
      }
      if (target === 'filter') {
        await openFilterSheet(page, demo);
        await page.locator(deletedSetting).nth(0).locator('button').nth(3).click({ timeout: 2000 });
        return;
      }
      await chooseFirstMember(page, demo);
      if (target === 'list') {
        await page.locator(`main a[href$="/operations/${refund.id}"]`).waitFor();
        return;
      }
      const groupUrl = `${demo.appUrl}/g/${demo.token}`;
      if (target === 'offers' || target === 'chosen' || target === 'search') {
        await page.goto(`${groupUrl}/nouveau-revenu`);
        await page.locator('form input[type="text"]').first().fill('Chalet', { timeout: 3000 });
        await page.locator('form input[inputmode="decimal"]').first().fill('40,00');
        const choices = page.locator('form section[aria-labelledby] h2 + div > button');
        if (target !== 'offers') {
          await choices[target === 'chosen' ? 'first' : 'last']().click();
        }
        await page
          .locator(target === 'search' ? 'dialog[open] li' : 'form section')
          .first()
          .waitFor();
        return;
      }
      if (target === 'modify') {
        await page.goto(`${groupUrl}/operations/${refund.id}/modifier`);
        await page.locator('form').waitFor({ timeout: 3000 });
        return;
      }
      await page.goto(`${groupUrl}/operations/${target === 'detail' || target === 'deleted' ? refund.id : chalet.id}`);
      await page.locator('article').waitFor();
      // At the foot of the chalet, the way to say it was given back comes before its deletion, which is alone there in an earlier version.
      const foot = page.locator('article > div button');
      if (target === 'delete') {
        await foot.last().click();
        await page.locator('dialog[open]').waitFor();
      }
      if (target === 'several') {
        await page.locator('article > header button').click({ timeout: 2000 });
        await page.locator('dialog[open] li').first().waitFor();
      }
      if (target === 'all' || target === 'part') {
        await foot.nth(1).waitFor({ timeout: 2000 });
        await foot.first().click();
        const tabs = page.locator('dialog[open] form [role="group"] button');
        await tabs.first().waitFor();
        if (target === 'part') {
          await tabs.last().click();
          await page.locator('dialog[open] input[inputmode="decimal"]').fill('40,00');
        }
      }
    },
    leave: async (demo) => {
      for (const operation of written) {
        await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), deleted: true });
      }
      written = [];
    },
  };
};

/**
 * A delivery of 92,10 € read on a receipt, paid by the first member, who I am and the only one to have a dish of the seven who share it: its detail
 * before a reminder (`asked` false) and after it; or where the third member alone misses something, without notifications (`unreachable`); `offline`
 * cuts the network once it is shown. Phones are subscribed with a key that is no point of P-256, on which the Worker stops before it sends anything.
 */
const reminder = ({
  asked = false,
  unreachable = false,
  offline = false,
  dark = false,
  narrow = false,
}: {
  asked?: boolean;
  unreachable?: boolean;
  offline?: boolean;
  dark?: boolean;
  narrow?: boolean;
} = {}): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      if (dark) {
        await page.emulateMedia({ colorScheme: 'dark' });
      }
      if (narrow) {
        await page.setViewportSize({ width: 360, height: 780 });
      }
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const members = group.members.map((member) => member.id);
      const sharing = unreachable ? members.slice(0, 3) : members.slice(0, 7);
      const operation = { id: `captures-relance-${crypto.randomUUID()}`, title: 'Livraison', date: '2026-11-24' };
      const dish = (label: string, amount: number, served: (string | undefined)[], at: number) => ({
        id: `i${String(at)}`,
        label,
        amount,
        members: served,
      });
      const dishes: [string, number][] = [
        ['Burger classique', 1_390],
        ['Menu poulet croustillant', 1_550],
        ['Wrap végétarien', 1_190],
        ['Poke saumon', 1_350],
        ['Salade César', 1_290],
        ['Burger bacon', 1_390],
        ['Tacos poulet', 1_050],
      ];
      const items = dishes
        .slice(0, sharing.length)
        .map(([label, amount], at) => dish(label, amount, at === 0 || (unreachable && at === 1) ? [sharing[at]] : [], at));
      await sendOperation(demo, {
        ...operation,
        emoji: '🥡',
        revisionId: crypto.randomUUID(),
        author: members[0],
        recordedAt: '2026-11-24T20:10:00Z',
        entry: {
          version: 3,
          kind: 'expense',
          payer: members[0],
          total: items.reduce((sum, { amount }) => sum + amount, 0),
          participants: sharing,
          lines: [],
          items,
        },
      });
      written = operation;
      // Each shot under its own phones, so that no reminder of another shot counts: the members reminded are those of the day, in the whole group.
      for (const [at, member] of members.slice(3, 7).entries()) {
        await fetch(`${demo.appUrl}/api/groups/${demo.token}/subscription`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            member,
            subscription: {
              endpoint: `https://fcm.googleapis.com/fcm/send/captures-${String(at)}`,
              keys: { p256dh: `B${'a'.repeat(86)}`, auth: 'b'.repeat(22) },
            },
          }),
        });
      }
      await chooseFirstMember(page, demo);
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}`);
      await page.locator('article').waitFor({ timeout: 3000 });
      const note = page.locator('article [role="status"]:not(:empty)');
      if (offline) {
        await page.context().setOffline(true);
      }
      if (asked) {
        await page.locator('article button[aria-disabled="false"]').click({ timeout: 3000 });
        await page.locator('article button[aria-disabled="true"]').waitFor({ timeout: 3000 });
      }
      // The version before says nothing of the reminders.
      await note.waitFor({ timeout: 3000 }).catch(() => undefined);
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
      }
      written = undefined;
    },
  };
};

/**
 * A bar of 60,00 € to complete, paid by the second member for the first three, who I am first, and the 20,00 € given back on it, sent through the API
 * under new ids at each shot and deleted after it: the list, with pizzas that expect me too, burgers I paid that wait for the others and tacos that leave me out, whole (`list`),
 * under « Me concerne » (`concerned`), a search that keeps the expenses to complete alone (`searched`), both filters of its banner (`mine`) or
 * « À compléter » alone (`group`), and the statistics under both (`statistics`); the detail of the bar by amounts (`left`), of the same bar read on a receipt (`dishes`), or
 * with a participant who took nothing (`missing`), of the income (`income`), the history of the bar once completed then opened again, its last version
 * unfolded (`history`), or the sheet to restore its first version over the complete one (`restore`).
 */
const expenseToComplete = (
  target:
    | 'list'
    | 'concerned'
    | 'searched'
    | 'mine'
    | 'group'
    | 'statistics'
    | 'left'
    | 'dishes'
    | 'missing'
    | 'rest'
    | 'share'
    | 'splitDishes'
    | 'splitAmounts'
    | 'refused'
    | 'income'
    | 'history'
    | 'restore',
  { dark = false, narrow = false }: { dark?: boolean; narrow?: boolean } = {},
): Pick<Screen, 'reach' | 'leave'> => {
  const bannered = target === 'mine' || target === 'group' || target === 'statistics';
  const listed = bannered || target === 'list' || target === 'concerned' || target === 'searched';
  let written: { id: string; title: string; date: string }[] = [];
  return {
    reach: async (page, demo) => {
      if (dark) {
        await page.emulateMedia({ colorScheme: 'dark' });
      }
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first = '', second = '', third = ''] = group.members.map((member) => member.id);
      const bar = { id: `captures-bar-${crypto.randomUUID()}`, title: 'Bar du port', date: '2026-12-08' };
      const refund = { id: `captures-geste-${crypto.randomUUID()}`, title: 'Geste commercial', date: '2026-12-08' };
      const send = async (recordedAt: string, author: string, entry: object) => {
        await sendOperation(demo, {
          ...bar,
          revisionId: crypto.randomUUID(),
          author,
          recordedAt,
          entry: { version: 3, kind: 'expense', payer: second, total: 6_000, participants: [first, second, third], lines: [], ...entry },
        });
        written = [bar];
      };
      const dishes = [
        { id: 'i1', label: 'Planche mixte', amount: 1_800, members: [first, second] },
        { id: 'i2', label: 'Tapas', amount: 1_250, members: [first, third] },
        { id: 'i3', label: 'Pinte de blonde', amount: 1_450, members: [second] },
      ];
      // One refused leaves something to give once the Mojito is taken.
      const drinks = (members: string[]) => [
        { id: 'i4', label: 'Mojito', amount: target === 'refused' ? 900 : 1_500, members },
        ...(target === 'refused' ? [{ id: 'i5', label: 'Verre de blanc', amount: 600, members: [] }] : []),
      ];
      const amounts = { lines: [{ member: second, amount: 1_490 }] };
      const complete = { lines: [first, second, third].map((member, at) => ({ member, amount: [1_790, 1_490, 2_720][at] })) };
      await send(
        '2026-12-08T21:10:00Z',
        second,
        target === 'dishes' || target === 'splitDishes' || target === 'refused'
          ? { items: [...dishes, ...drinks([])] }
          : target === 'missing'
            ? { items: [{ id: 'i1', label: 'Tournée', amount: 6_000, members: [first, second] }] }
            : target === 'rest' || target === 'share'
              ? { lines: [first, second, third].map((member, at) => ({ member, amount: [1_790, 1_490, 2_250][at] })) }
              : amounts,
      );
      if (target === 'history' || target === 'restore') {
        await send('2026-12-08T22:30:00Z', third, complete);
      }
      if (target === 'history') {
        await send('2026-12-09T08:15:00Z', second, { lines: complete.lines.slice(0, 2) });
      }
      if (listed) {
        const others = [
          { title: 'Pizzas du port', emoji: '🍕', payer: second, total: 6_100, participants: [first, second], served: second },
          { title: 'Burgers du port', emoji: '🍔', payer: first, total: 6_518, participants: [first, second, third], served: first },
          { title: 'Tacos du port', emoji: '🌮', payer: third, total: 4_687, participants: [second, third], served: third },
        ];
        for (const { title, emoji, payer, total, participants, served } of others) {
          const operation = { id: `captures-a-completer-${crypto.randomUUID()}`, title, date: '2026-12-07' };
          await sendOperation(demo, {
            ...operation,
            emoji,
            revisionId: crypto.randomUUID(),
            author: payer,
            recordedAt: '2026-12-07T21:10:00Z',
            entry: { version: 3, kind: 'expense', payer, total, participants, lines: [{ member: served, amount: 1_290 }] },
          });
          written.push(operation);
        }
      }
      if (listed || target === 'income') {
        await sendOperation(demo, {
          ...refund,
          revisionId: crypto.randomUUID(),
          author: second,
          recordedAt: '2026-12-08T22:40:00Z',
          refundOf: bar.id,
          entry: { version: 1, kind: 'income', payer: second, total: 2_000, lines: [first, second, third].map((member) => ({ member, weight: 1 })) },
        });
        written = [refund, ...written];
      }
      await chooseFirstMember(page, demo);
      if (target === 'concerned') {
        await page.locator(filterPills).first().click();
        await page.locator(`${filterPills}[aria-pressed="true"]`).waitFor();
      }
      if (target === 'searched') {
        await page.locator(filterOpener).click();
        await page.locator('dialog[open] input[type="search"]').first().fill('du port');
        await page.locator('dialog[open] > div > button:last-child').click();
        await page.locator(filterSummary).waitFor();
      }
      if (narrow) {
        await page.setViewportSize({ width: 360, height: 780 });
      }
      if (bannered) {
        // The only button of the list: a version without the banner fails here.
        await page.locator('main button:has(svg)').first().click({ timeout: 3000 });
        await page.locator(`${filterPills}[aria-pressed="true"]`).nth(1).waitFor();
        if (target === 'group') {
          await page.locator(filterPills).first().click();
        }
        if (target === 'statistics') {
          await page.locator('nav a[href$="/statistiques"]').click();
          await page.locator('main > button').waitFor();
        }
      }
      if (listed) {
        return;
      }
      const shown = `${demo.appUrl}/g/${demo.token}/operations/${target === 'income' ? refund.id : bar.id}`;
      if (target === 'history' || target === 'restore') {
        await page.goto(`${shown}/historique`);
        const card = `main ol > li:nth-child(${target === 'history' ? '1' : '2'})`;
        await page.locator(`${card} button`).first().click({ timeout: 3000 });
        await page.locator(`${card} button[aria-expanded="true"]`).waitFor();
        if (target === 'restore') {
          await page.locator(`${card} button[aria-haspopup="dialog"]`).click({ timeout: 3000 });
          await page.locator('dialog[open]').waitFor();
        }
        return;
      }
      await page.goto(shown);
      await page.locator('article').waitFor({ timeout: 3000 });
      if (target === 'share') {
        await page.getByRole('button', { name: /^Partager à / }).click({ timeout: 3000 });
        await page.locator('dialog[open]').waitFor({ timeout: 3000 });
      }
      if (target === 'splitDishes' || target === 'splitAmounts' || target === 'refused') {
        await page.locator('a[href$="?etape=repartition"]').click({ timeout: 3000 });
        await page.locator('form').waitFor({ timeout: 3000 });
      }
      if (target === 'refused') {
        // The third takes the dish on another phone, which this one has not read when the first, who I am, takes it too.
        await send('2026-12-08T22:30:00Z', third, { items: [...dishes, ...drinks([third])] });
        await page.getByRole('button', { name: /^Mojito/ }).click({ timeout: 3000 });
        await page
          .locator('dialog[open]')
          .getByRole('button', { name: /\(moi\)$/ })
          .click({ timeout: 3000 });
        await page.locator('dialog[open]').getByRole('button', { name: 'OK' }).click({ timeout: 3000 });
        await page.locator('header button[type="submit"]').click({ timeout: 3000 });
        await page.locator('article [role="alert"]').waitFor({ timeout: 5000 });
      }
    },
    leave: async (demo) => {
      for (const operation of written) {
        await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), deleted: true });
      }
      written = [];
    },
  };
};

/** Groceries of 45,00 € shared equally by the first three members, paid and added by the third. */
const equalExpense = (): Pick<Screen, 'reach' | 'leave'> =>
  sentDetail('egale', ([first, second, third]) => ({
    title: 'Courses du marché',
    date: '2026-11-27',
    author: third,
    recordedAt: '2026-11-27T17:40:00Z',
    entry: { version: 1, kind: 'expense', payer: third, total: 4_500, lines: [first, second, third].map((member) => ({ member, weight: 1 })) },
  }));

/** Pizzas of 38,50 € paid by the first member, who I am, by amounts, drinks of 6,00 € apart for the other two, added by the second. */
const amountsExpense = (): Pick<Screen, 'reach' | 'leave'> =>
  sentDetail('montants', ([first, second, third]) => ({
    title: 'Pizzas',
    date: '2026-11-28',
    author: second,
    recordedAt: '2026-11-28T20:15:00Z',
    entry: {
      version: 2,
      kind: 'expense',
      payer: first,
      total: 3_850,
      lines: [
        { member: first, amount: 1_200 },
        { member: second, amount: 1_150 },
        { member: third, amount: 900 },
      ],
      items: [{ label: 'Boissons', amount: 600, members: [second, third] }],
    },
  }));

/**
 * The dinner of the history's mock-up, sent through the API under a new id at each shot, its history reached with its second version unfolded,
 * and deleted after the shot: added by the second member (84,01 €, wine for the first and third), then a separate amount of 6,00 € for the first
 * three added by the third (90,01 €), then a new title by the first, who I am; each revision with the time its phone recorded it. `dark` shows it
 * in the dark theme; `deleted` adds a deletion by the second as a fourth version; `version` shows the screen of that version instead of the
 * history, reached by its card; `restore` asks to restore the first version from its screen (`ask`), or restores it and shows the history after
 * (`done`). The version before has no history: its screen is absent.
 */
const dinnerHistory = ({
  dark = false,
  deleted = false,
  version,
  restore,
}: { dark?: boolean; deleted?: boolean; version?: number; restore?: 'ask' | 'done' } = {}): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second, third] = group.members.map((member) => member.id);
      const operation = { id: `captures-historique-${crypto.randomUUID()}`, title: 'Dîner', date: '2026-11-21' };
      const wine = { label: 'Vin', amount: 2_400, members: [first, third] };
      const entry = (total: number, items: readonly object[]) => ({
        version: 2,
        kind: 'expense',
        payer: second,
        total,
        lines: [
          { member: first, weightHundredths: 150 },
          { member: second, weightHundredths: 100 },
          { member: third, weightHundredths: 100 },
        ],
        items,
      });
      const items = [wine, { amount: 600, members: [first, second, third] }];
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: second,
        recordedAt: '2026-11-21T22:12:00Z',
        entry: entry(8_401, [wine]),
      });
      written = operation;
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: third,
        recordedAt: '2026-11-22T09:05:00Z',
        entry: entry(9_001, items),
      });
      written = { ...operation, title: 'Dîner du samedi' };
      await sendOperation(demo, {
        ...written,
        revisionId: crypto.randomUUID(),
        author: first,
        recordedAt: '2026-11-22T17:30:00Z',
        entry: entry(9_001, items),
      });
      if (deleted) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), author: second, recordedAt: '2026-11-29T17:40:00Z', deleted: true });
        // Already deleted: nothing left for `leave` to delete.
        written = undefined;
      }
      if (dark) {
        await page.emulateMedia({ colorScheme: 'dark' });
      }
      await chooseFirstMember(page, demo);
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}/historique`);
      const shown = restore === undefined ? version : 1;
      if (shown !== undefined) {
        // Its card, the latest first, unfolded on its way to its screen.
        const card = `main ol > li:nth-child(${String((deleted ? 4 : 3) - shown + 1)})`;
        await page.locator(`${card} button`).first().click();
        await page.locator(`${card} a[href*="/versions/"]`).click();
        await page.getByRole('heading', { level: 1, name: /^Version \d+ \/ \d+$/ }).waitFor();
        if (restore !== undefined) {
          await page.locator('main article > button').click();
          await page.locator('dialog[open]').waitFor();
          if (restore === 'done') {
            await page.locator('dialog[open] button').first().click();
            await page.locator('[role="status"]').waitFor();
            // Sent before the shot: `leave` deletes the dinner after it.
            await page
              .locator('main ol > li:first-child')
              .filter({ hasNotText: /attente/ })
              .waitFor();
            written = { ...operation };
          }
        }
        return;
      }
      // The second version of the thread, the latest first, unfolded.
      await page.locator('main ol > li:nth-child(2) button').click();
      await page.locator('main ol > li:nth-child(2) button[aria-expanded="true"]').waitFor();
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * Pizzas of 30,00 € for the first three members, paid by the second, then a promo code of 15,00 € for the first alone, who I am, added by the second
 * a day later: 15,00 € paid, my share -5,00 €, the expense owing me 5,00 €. Sent through the API under a new id at each shot, the latest
 * expense of the list, and deleted after the shot. `target` reaches its detail, the list, its history with the second version unfolded, or the
 * split's step of its form. The build of `--avant`, before discounts were read, cannot open their detail or form: those shots are absent there.
 */
const discountExpense = (target: 'detail' | 'list' | 'history' | 'split'): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second, third] = group.members.map((member) => member.id);
      const operation = { id: `captures-remise-${crypto.randomUUID()}`, title: 'Pizzas en promo', date: '2026-11-30' };
      const entry = (items: readonly object[]) => ({
        version: 2,
        kind: 'expense',
        payer: second,
        total: 3_000,
        lines: [first, second, third].map((member) => ({ member, weightHundredths: 100 })),
        ...(items.length === 0 ? {} : { items }),
      });
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: second,
        recordedAt: '2026-11-30T19:10:00Z',
        entry: entry([]),
      });
      written = operation;
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: second,
        recordedAt: '2026-12-01T08:20:00Z',
        entry: entry([{ label: 'Code promo', amount: -1_500, members: [first] }]),
      });
      await chooseFirstMember(page, demo);
      if (target === 'list') {
        await page.locator(`main a[href$="/operations/${operation.id}"]`).waitFor();
        return;
      }
      if (target === 'history') {
        await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}/historique`);
        await page.locator('main ol > li:first-child button').click();
        await page.locator('main ol > li:first-child button[aria-expanded="true"]').waitFor();
        return;
      }
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}${target === 'split' ? '/modifier' : ''}`);
      if (target === 'split') {
        await page.getByRole('button', { name: 'Modifier la répartition' }).click();
        await page.locator('[role="tablist"]').waitFor({ timeout: 2000 });
        return;
      }
      await page.locator('article').waitFor();
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * Burgers of 40,00 € for the first three members, paid by the second, then the description of each burger and of a sauce without a label added by
 * the third a day later: a classic burger for the first, a long description, a veggie one for the third, the sauce for the second, the rest to the
 * three. Sent through the API under a new id at each shot, deleted after it. `target` reaches its detail, or its history with the second version
 * unfolded; the build of `--avant`, before separate amounts had a description, refuses the second version: its detail shows the first one, and
 * its history is absent.
 */
const describedExpense = (target: 'detail' | 'history'): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second, third] = group.members.map((member) => member.id);
      const operation = { id: `captures-description-${crypto.randomUUID()}`, title: 'Burgers livrés', date: '2026-12-04' };
      const entry = (described: boolean) => ({
        version: 2,
        kind: 'expense',
        payer: second,
        total: 4_000,
        lines: [first, second, third].map((member) => ({ member, weightHundredths: 100 })),
        items: [
          {
            label: 'Burger classique',
            ...(described ? { description: 'Cheddar, Bacon, Oignons frits, Sauce barbecue, Frites maison ×2, Cuisson à point' } : {}),
            amount: 1_450,
            members: [first],
          },
          { label: 'Burger veggie', ...(described ? { description: 'Galette de pois chiches, Sans oignons' } : {}), amount: 1_350, members: [third] },
          { ...(described ? { description: 'Sauce curry ×2' } : {}), amount: 300, members: [second] },
        ],
      });
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: second,
        recordedAt: '2026-12-04T19:40:00Z',
        entry: entry(false),
      });
      written = operation;
      const described = sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: third,
        recordedAt: '2026-12-05T09:15:00Z',
        entry: entry(true),
      });
      // The detail of the build of `--avant`, which refuses descriptions, shows the first version: the same burgers, without them.
      await (target === 'detail' ? described.catch(() => undefined) : described);
      await chooseFirstMember(page, demo);
      if (target === 'history') {
        await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}/historique`);
        await page.locator('main ol > li:first-child button').first().click();
        await page.locator('main ol > li:first-child button[aria-expanded="true"]').waitFor();
        return;
      }
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}`);
      await page.locator('article').waitFor();
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * Crêpes of 24,00 € for the first three members, paid by the second, then two captures of the receipt added by the third a day later, their bytes
 * never sent: the history reads the references alone. Sent through the API under a new id at each shot, deleted after it. `target` reaches the
 * history with both versions unfolded, or the sheet that restores the first one; the build of `--avant`, which cannot restore a version that differs only by its captures, lacks that shot.
 */
const capturesExpense = (target: 'history' | 'restore'): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second, third] = group.members.map((member) => member.id);
      const operation = { id: `captures-tickets-${crypto.randomUUID()}`, title: 'Crêpes livrées', date: '2026-11-30' };
      const entry = {
        version: 1,
        kind: 'expense',
        payer: second,
        total: 2_400,
        lines: [first, second, third].map((member) => ({ member, weight: 1 })),
      };
      await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), author: second, recordedAt: '2026-11-30T19:10:00Z', entry });
      written = operation;
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: third,
        recordedAt: '2026-12-01T08:20:00Z',
        captures: [{ version: 'A'.repeat(22) }, { version: 'B'.repeat(22) }],
        entry,
      });
      await chooseFirstMember(page, demo);
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}/historique`);
      for (const card of ['first-child', 'nth-child(2)']) {
        await page.locator(`main ol > li:${card} button`).first().click();
        await page.locator(`main ol > li:${card} button[aria-expanded="true"]`).waitFor();
      }
      if (target === 'restore') {
        await page.locator('main ol > li:nth-child(2) button[aria-haspopup="dialog"]').click({ timeout: 2000 });
        await page.locator('dialog[open]').waitFor();
      }
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * The order of 65,18 € kept with its two invented captures, as a phone sends it: the value of each capture, then the expense that cites them, its
 * first three dishes each to one member and the rest to the first three, paid by the first; sent through the API under a new id at each shot,
 * deleted after it, and opened in « Modifier la dépense ». `second` serves the second capture as offline (its picture failing) or as missing on the
 * server since twenty minutes; `rank` opens the viewer on that capture, `remove` asks to take it out from there. `add` touches « + Ajouter »:
 * `read` keeps the top capture alone, its amount the sum of its dishes, and adds the bottom one, read on the split; `ask` stops on the question
 * of the capture lost.
 */
const keptExpense = ({
  second,
  rank,
  remove = false,
  add,
}: { second?: 'offline' | 'lost'; rank?: number; remove?: boolean; add?: 'read' | 'ask' } = {}): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const browser = page.context().browser();
      if (browser === null) {
        throw new Error('no browser to draw the captures');
      }
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const three = group.members.slice(0, 3).map((member) => member.id);
      const operation = { id: `captures-gardees-${crypto.randomUUID()}`, title: 'Chez Paulette Burgers', date: '2026-12-04' };
      const kept = await Promise.all((add === 'read' ? [pauletteTop] : [pauletteTop, pauletteBottom]).map((lines) => keptCapture(browser, lines)));
      const versions: string[] = [];
      for (const capture of kept) {
        const value = encodeStoredCapture(capture);
        const version = await captureVersion(value);
        const response = await fetch(`${demo.appUrl}/api/groups/${demo.token}/operations/${operation.id}/captures/${version}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: value,
        });
        if (!response.ok) {
          throw new Error(`capture not kept: ${String(response.status)}`);
        }
        versions.push(version);
      }
      const read = readReceiptOrder(kept.map((capture) => capture.reading));
      if (read.kind !== 'order') {
        throw new Error('the two captures read as one order');
      }
      const items = [
        ...read.order.dishes.map((dish, index) => ({
          label: dish.label,
          // Its choices, as the import fills its description; those of the demo are too short to be cut at 200 characters.
          ...(dish.options === undefined ? {} : { description: dish.options.join(', ') }),
          amount: dish.amounts.reduce((sum, amount) => sum + amount, 0),
          members: index < 3 ? three.slice(index, index + 1) : three,
        })),
        ...read.order.fees.map((fee) => ({ label: fee.label, amount: fee.amount, members: three })),
      ];
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: three[0],
        recordedAt: '2026-12-04T19:50:00Z',
        captures: versions.map((version) => ({ version })),
        entry: {
          version: 2,
          kind: 'expense',
          payer: three[0],
          total: items.reduce((sum, item) => sum + item.amount, 0),
          lines: [],
          items,
        },
      });
      written = operation;
      const [, other] = versions;
      if (second !== undefined && other !== undefined) {
        // Through the context, which also routes the requests of the service worker that preloads the captures. Offline, its picture only, its
        // reading on the phone already; lost, both.
        await page
          .context()
          .route(new RegExp(`/captures/${other}${second === 'offline' ? '' : '(/reading)?'}$`), (route) =>
            second === 'offline'
              ? route.abort('internetdisconnected')
              : route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'capture_not_found' }) }),
          );
        if (second === 'lost') {
          const key = `${operation.id}/${other}`;
          await page.addInitScript((missing) => {
            localStorage.setItem('la-pince:captures-missing', JSON.stringify({ [missing]: Date.now() - 20 * 60_000 }));
          }, key);
        }
      }
      await chooseFirstMember(page, demo);
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}/modifier`);
      const thumbnails = page.locator('form section[aria-label]:not([data-gap]) ul button');
      await thumbnails.nth(kept.length - 1).waitFor({ timeout: 5000 });
      if (second === undefined) {
        await page
          .locator('form section[aria-label] ul img')
          .nth(kept.length - 1)
          .waitFor();
      }
      if (add !== undefined) {
        const adding = page.locator('form section[aria-label] button[aria-label="Ajouter une capture"]');
        if (add === 'ask') {
          await adding.click({ timeout: 5000 });
          await page.locator('[role="alert"] button').first().waitFor({ timeout: 2000 });
          return;
        }
        const chooser = page.waitForEvent('filechooser');
        // Awaited below: a version without the tile fails at its click first.
        chooser.catch(() => undefined);
        await adding.click({ timeout: 5000 });
        await (await chooser).setFiles(await receiptCapture(browser, pauletteBottom, 'capture-2.png'));
        await page.locator('form section[data-gap] ul img').nth(1).waitFor({ timeout: 60_000 });
        await page.getByText(/ajoutée :/).waitFor({ timeout: 60_000 });
        return;
      }
      if (rank === undefined) {
        return;
      }
      await thumbnails.nth(rank - 1).click();
      await page.locator('dialog[open] section:not([inert])').waitFor({ timeout: 2000 });
      await page.waitForFunction((index) => {
        const track = document.querySelector('dialog[open] section:not([inert])')?.parentElement;
        return track !== null && track !== undefined && Math.abs(track.scrollLeft - index * track.clientWidth) < 1;
      }, rank - 1);
      if (remove) {
        await page.locator('dialog[open] header button').last().click();
        await page.locator('dialog[open]').nth(1).waitFor({ timeout: 2000 });
      }
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/**
 * The pizzas of the mock-ups, deleted: added by the first member, who I am (35,50 €), modified by the second (38,50 €, paid by them, drinks of 6,00 €
 * apart for the second and third), then deleted by the second; sent through the API under a new id at each shot, its detail reached. `dark` shows
 * it in the dark theme; `restore` asks to restore it from the bar of its detail (`ask`), or restores it and shows the detail after, with its band
 * (`done`), deleted again after the shot.
 */
const deletedPizzas = ({ dark = false, restore }: { dark?: boolean; restore?: 'ask' | 'done' } = {}): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second, third] = group.members.map((member) => member.id);
      const deletion = { id: `captures-supprimee-${crypto.randomUUID()}`, title: 'Pizzas', date: '2026-11-28' };
      const operation = { ...deletion, emoji: '🍕' };
      const entry = (total: number) => ({
        version: 2,
        kind: 'expense',
        payer: second,
        total,
        lines: [
          { member: first, amount: 1_200 },
          { member: second, amount: total - 2_700 },
          { member: third, amount: 900 },
        ],
        items: [{ label: 'Boissons', amount: 600, members: [second, third] }],
      });
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: first,
        recordedAt: '2026-11-28T19:00:00Z',
        entry: entry(3_550),
      });
      await sendOperation(demo, {
        ...operation,
        revisionId: crypto.randomUUID(),
        author: second,
        recordedAt: '2026-11-28T20:15:00Z',
        entry: entry(3_850),
      });
      await sendOperation(demo, { ...deletion, revisionId: crypto.randomUUID(), author: second, recordedAt: '2026-11-29T17:40:00Z', deleted: true });
      if (dark) {
        await page.emulateMedia({ colorScheme: 'dark' });
      }
      await chooseFirstMember(page, demo);
      await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}`);
      await page.locator('main article').waitFor();
      if (restore === undefined) {
        return;
      }
      await page.locator('header button[aria-haspopup="dialog"]').click();
      await page.locator('dialog[open]').waitFor();
      if (restore === 'done') {
        await page.locator('dialog[open] button').first().click();
        await page.locator('[role="status"]').waitFor();
        // Sent before the shot: `leave` deletes the pizzas again after it.
        written = deletion;
        await page
          .locator('main article p')
          .filter({ hasText: /attente/ })
          .waitFor({ state: 'detached' });
      }
    },
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

/** The history of an operation of the demo group, imported once: a single version, of Tricount, without time. */
async function openImportedHistory(page: Page, demo: Demo): Promise<void> {
  await chooseFirstMember(page, demo);
  await page.locator(operationLink).first().click();
  await page.locator('main a[href$="/historique"]').click();
  await page.locator('main ol > li').first().waitFor();
}

/**
 * The restaurant of the mock-ups entered on the split's step: a bottle of 28,00 for three of four, the total of each beside the lines, then the
 * expense saved and its detail.
 */
export async function splitJourney(page: Page, demo: Demo): Promise<void> {
  await openNewExpense(page, demo);
  await page.waitForTimeout(600);
  await page.locator('form input[type="text"]').first().pressSequentially('Chez Lulu', { delay: 40 });
  await page.locator('form input[inputmode="decimal"]').first().pressSequentially('124', { delay: 60 });
  for (let added = 1; added < 4; added += 1) {
    await page.locator('form ul button[aria-pressed="false"]').first().click();
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(600);
  await page.locator('form button[type="button"]').last().click();
  await page.waitForTimeout(1200);
  await page.locator(addItemButton).click();
  await page.waitForTimeout(600);
  await page.locator('dialog[open] input[type="text"]:not([inputmode])').first().pressSequentially('Bouteille', { delay: 50 });
  await page.locator('dialog[open] input[inputmode="decimal"]').pressSequentially('28', { delay: 80 });
  for (const place of [0, 1, 2]) {
    await page.locator('dialog[open] ul button').nth(place).click();
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(800);
  await page.locator('dialog[open] button[type="submit"]').click();
  await page.waitForTimeout(2200);
  await page.locator(saveButton).click();
  await page.locator('article').waitFor();
  await page.waitForTimeout(2500);
}

/** Sets the icon of the demo group through the API, `null` taking it away. */
const setIcon = async (demo: Demo, icon: string | { readonly group: string } | null): Promise<void> => {
  const response = await fetch(`${demo.appUrl}/api/groups/${demo.token}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ icon }),
  });
  if (!response.ok) {
    throw new Error(`icon not set: ${String(response.status)}`);
  }
};

/**
 * A screen of the demo group given the icon 🏡 through the API, taken away after the shot; `withoutEmoji` also sends an expense without emoji, the
 * latest of the list, deleted after the shot, so that the default emoji shows.
 */
const withIcon = (then: (page: Page, demo: Demo) => Promise<void>, withoutEmoji = false): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  return {
    reach: async (page, demo) => {
      await setIcon(demo, '🏡');
      if (withoutEmoji) {
        const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
        const [first, second] = group.members.map((member) => member.id);
        const operation = { id: `captures-icon-${crypto.randomUUID()}`, title: 'Divers', date: '2026-11-26' };
        await sendOperation(demo, {
          ...operation,
          revisionId: crypto.randomUUID(),
          entry: { version: 1, kind: 'expense', payer: second, lines: [{ member: first, amount: 1_250 }] },
        });
        written = operation;
      }
      await then(page, demo);
    },
    leave: async (demo) => {
      await setIcon(demo, null);
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
    },
  };
};

// Emoji of the group drawn for the shots, invented shapes on a transparent background (never a real logo nor a person): name and SVG content.
const DRAWN_EMOJI: readonly (readonly [string, string])[] = [
  [
    'Canard de bain',
    '<circle cx="120" cy="150" r="80" fill="#f5c518"/><circle cx="170" cy="80" r="48" fill="#f5c518"/><path d="M210 78l40 12-40 14z" fill="#e8742c"/><circle cx="182" cy="70" r="7" fill="#1c1917"/>',
  ],
  [
    'Le boulet',
    '<circle cx="128" cy="150" r="90" fill="#292524"/><circle cx="98" cy="120" r="18" fill="#a8a29e"/><path d="M170 70c20-40 50-40 60-20" stroke="#57534e" stroke-width="10" fill="none"/>',
  ],
  [
    'Soleil du gîte',
    '<circle cx="128" cy="128" r="64" fill="#f59e0b"/><g stroke="#f59e0b" stroke-width="14" stroke-linecap="round"><path d="M128 20v30M128 206v30M20 128h30M206 128h30M52 52l22 22M182 182l22 22M52 204l22-22M182 74l22-22"/></g>',
  ],
  [
    'Trèfle',
    '<circle cx="128" cy="80" r="46" fill="#2f6b4f"/><circle cx="80" cy="150" r="46" fill="#2f6b4f"/><circle cx="176" cy="150" r="46" fill="#2f6b4f"/><path d="M128 150v90" stroke="#2f6b4f" stroke-width="14"/>',
  ],
  [
    'Pastèque',
    '<path d="M24 100a104 104 0 0 0 208 0z" fill="#3a8a3a"/><path d="M40 100a88 88 0 0 0 176 0z" fill="#e5484d"/><g fill="#1c1917"><circle cx="100" cy="130" r="6"/><circle cx="128" cy="150" r="6"/><circle cx="156" cy="130" r="6"/></g>',
  ],
];

/** A drawing of 256 px on a transparent background, as a PNG drawn by the browser. */
const drawnPng = async (page: Page, svg: string, background = 'transparent'): Promise<Buffer> => {
  const browser = page.context().browser();
  if (browser === null) {
    throw new Error('no browser to draw the emoji');
  }
  const painter = await browser.newPage({ viewport: { width: 256, height: 256 }, deviceScaleFactor: 1 });
  try {
    await painter.setContent(
      `<body style="margin:0;background:${background}"><svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">${svg}</svg></body>`,
    );
    return await painter.screenshot({ omitBackground: background === 'transparent' });
  } finally {
    await painter.close();
  }
};

// Keywords of the first emoji drawn, which the screen of an emoji opened shows.
const FIRST_KEYWORDS = ['bain', 'jouet'];

/**
 * A screen of the demo group given drawn emoji of the group through the API, the first one its icon, deleted after the shot with the icon taken
 * away; the lines of the emoji deleted stay in the local base of the run, as the server keeps them, and no screen shows them. `used` also sends
 * three expenses showing the first one, the latest of the list, deleted after the shot.
 */
const withGroupEmoji = (then: (page: Page, demo: Demo) => Promise<void>, used = false): Pick<Screen, 'reach' | 'leave'> => {
  const created: string[] = [];
  const written: { id: string; title: string; date: string }[] = [];
  return {
    reach: async (page, demo) => {
      for (const [index, [name, svg]] of DRAWN_EMOJI.entries()) {
        const id = `captures-${crypto.randomUUID()}`;
        const form = new FormData();
        form.append('id', id);
        form.append('name', name);
        form.append('keywords', JSON.stringify(index === 0 ? FIRST_KEYWORDS : []));
        form.append('image', new Blob([new Uint8Array(await drawnPng(page, svg))], { type: 'image/png' }), 'emoji.png');
        const response = await fetch(`${demo.appUrl}/api/groups/${demo.token}/emoji`, { method: 'POST', body: form });
        if (!response.ok) {
          throw new Error(`emoji not imported: ${String(response.status)}`);
        }
        created.push(id);
      }
      const [icon] = created;
      if (icon !== undefined) {
        await setIcon(demo, { group: icon });
      }
      if (used && icon !== undefined) {
        const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
        const [first, second] = group.members.map((member) => member.id);
        for (const title of ['Bain moussant', 'Canard en plastique', 'Bouée']) {
          const operation = { id: `captures-used-${crypto.randomUUID()}`, title, date: '2026-11-26' };
          await sendOperation(demo, {
            ...operation,
            revisionId: crypto.randomUUID(),
            emoji: { group: icon },
            entry: { version: 1, kind: 'expense', payer: second, lines: [{ member: first, amount: 800 }] },
          });
          written.push(operation);
        }
      }
      await then(page, demo);
    },
    leave: async (demo) => {
      await setIcon(demo, null);
      for (const operation of written.splice(0)) {
        await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), deleted: true });
      }
      for (const id of created.splice(0)) {
        await fetch(`${demo.appUrl}/api/groups/${demo.token}/emoji/${id}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ replacement: null }),
        });
      }
    },
  };
};

/** Opens the screen of the emoji of the group from its line on the tab Le groupe, ready once their images are there. */
const openGroupEmoji = async (page: Page, demo: Demo): Promise<void> => {
  await openGroupTab(page, demo);
  await page.locator('main a[href$="/moi/groupe/emoji"]').click();
  await page.locator('main li img').first().waitFor();
  await settle(page);
};

// Tags drawn for the shots, invented: the types beside « Catégorie », by name and hue, then the tags of each type, an archived one marked.
const DEMO_TAG_TYPES: readonly (readonly [string, number])[] = [
  ['Événement', 276],
  ['Lieu', 15],
];
const DEMO_TAGS: readonly (readonly [type: number, name: string, archived?: boolean])[] = [
  [-1, 'Activités'],
  [-1, 'Bar'],
  [-1, 'Cadeaux'],
  [-1, 'Courses'],
  [-1, 'Logement'],
  [-1, 'Resto'],
  [-1, 'Santé'],
  [-1, 'Transport'],
  [-1, 'Livraison', true],
  [0, 'Rallye'],
  [0, 'Anniversaire'],
  [0, 'Week-end au lac', true],
  [1, 'Lac d’Annecy'],
  [1, 'Montagne'],
  [1, 'Vallée du Rhône et Drôme'],
];
// Expenses written for the shots, invented: a title, the names of its tags, by type, and its amount in cents, 15,00 € unless said.
type Tagged = readonly (readonly [string, readonly string[], number?])[];
const DEMO_TAGGED: Tagged = [
  ['Pizzeria', ['Resto', 'Rallye']],
  ['Brasserie', ['Resto', 'Lac d’Annecy']],
  ['Crêperie', ['Resto']],
  ['Supermarché', ['Courses', 'Montagne']],
  ['Marché', ['Courses']],
  ['Apéro', ['Bar', 'Rallye']],
  ['Péage A7', ['Transport', 'Rallye', 'Vallée du Rhône et Drôme']],
  ['Essence', ['Transport', 'Vallée du Rhône et Drôme']],
  ['Gîte', ['Logement', 'Montagne']],
  ['Pédalo', ['Week-end au lac', 'Lac d’Annecy']],
  ['Pizza livrée', ['Livraison']],
];

const sendJson = async (demo: Demo, method: string, path: string, body?: object): Promise<void> => {
  const response = await fetch(`${demo.appUrl}/api/groups/${demo.token}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    throw new Error(`${method} ${path} refused: ${String(response.status)} ${await response.text()}`);
  }
};

/**
 * A screen of the demo group given invented tags through the API: two types beside « Catégorie », the tags of each, archived ones included, and
 * expenses carrying them, the latest of the list; the expenses, the tags of « Catégorie » and the two types are deleted after the shot.
 */
const withTags = (then: (page: Page, demo: Demo) => Promise<void>, tagged: Tagged = DEMO_TAGGED): Pick<Screen, 'reach' | 'leave'> => {
  const types: string[] = [];
  const categoryTags: string[] = [];
  const written: { id: string; title: string; date: string }[] = [];
  return {
    reach: async (page, demo) => {
      for (const [name, hue] of DEMO_TAG_TYPES) {
        const id = `captures-${crypto.randomUUID()}`;
        await sendJson(demo, 'POST', '/tag-types', { id, name, hue });
        types.push(id);
      }
      const ids = new Map<string, readonly [type: string, id: string]>();
      for (const [place, name, archived = false] of DEMO_TAGS) {
        const type = types[place] ?? 'category';
        const id = `captures-${crypto.randomUUID()}`;
        await sendJson(demo, 'POST', '/tags', { id, type, name });
        // Kept for the cleanup before the archiving, which may fail and leave the name taken for the next shot.
        if (type === 'category') {
          categoryTags.push(id);
        }
        if (archived) {
          await sendJson(demo, 'PATCH', `/tags/${id}`, { archived: true });
        }
        ids.set(name, [type, id]);
      }
      const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as { members: { id: string }[] };
      const [first, second] = group.members.map((member) => member.id);
      for (const [title, names, amount = 1_500] of tagged) {
        const operation = { id: `captures-tagged-${crypto.randomUUID()}`, title, date: '2026-11-26' };
        await sendOperation(demo, {
          ...operation,
          revisionId: crypto.randomUUID(),
          tags: Object.fromEntries(
            names.map((name) => {
              const entry = ids.get(name);
              if (entry === undefined) {
                throw new Error(`no demo tag named ${name}`);
              }
              return entry;
            }),
          ),
          entry: { version: 1, kind: 'expense', payer: second, lines: [{ member: first, amount }] },
        });
        written.push(operation);
      }
      await then(page, demo);
    },
    leave: async (demo) => {
      for (const operation of written.splice(0)) {
        await sendOperation(demo, { ...operation, revisionId: crypto.randomUUID(), deleted: true });
      }
      for (const id of categoryTags.splice(0)) {
        await sendJson(demo, 'DELETE', `/tags/${id}`);
      }
      for (const id of types.splice(0)) {
        await sendJson(demo, 'DELETE', `/tag-types/${id}`);
      }
    },
  };
};

// Expenses of the shots of the block « Par étiquette »: amounts of a group's week end, every tag of « Catégorie » carried, two expenses without one.
const STATS_TAGGED: Tagged = [
  ['Pizzeria', ['Resto', 'Rallye'], 8_640],
  ['Brasserie', ['Resto', 'Lac d’Annecy'], 6_210],
  ['Crêperie', ['Resto'], 3_480],
  ['Supermarché', ['Courses', 'Montagne'], 9_215],
  ['Marché', ['Courses'], 2_760],
  ['Apéro', ['Bar', 'Rallye'], 4_150],
  ['Péage A7', ['Transport', 'Rallye', 'Vallée du Rhône et Drôme'], 3_870],
  ['Essence', ['Transport', 'Vallée du Rhône et Drôme'], 7_320],
  ['Gîte', ['Logement', 'Montagne'], 24_000],
  ['Pédalo', ['Week-end au lac', 'Lac d’Annecy'], 2_400],
  ['Bowling', ['Activités'], 5_600],
  ['Fleurs', ['Cadeaux'], 2_990],
  ['Pharmacie', ['Santé'], 1_245],
  ['Pizza livrée', ['Livraison'], 2_380],
  ['Glaces', ['Lac d’Annecy'], 1_150],
];

const TAG_BLOCK = 'Par étiquette';
const tagBlock = (page: Page): Locator => statsBlock(page, TAG_BLOCK);

/**
 * The statistics of the first member with the expenses of `STATS_TAGGED`, the block « Par étiquette » under the band, in the dark theme with
 * `dark`; `days` keeps them alone, by the days after the demo group's last expense, from the 26th to the 29th of November; `then` acts on the block.
 */
const openTagStats = (
  { days = true, dark = false }: { days?: boolean; dark?: boolean },
  then?: (page: Page) => Promise<void>,
): Pick<Screen, 'reach' | 'leave'> =>
  withTags(async (page, demo) => {
    if (dark) {
      await page.emulateMedia({ colorScheme: 'dark' });
    }
    await openStats(page, demo, async () => {
      if (days) {
        await page.locator(filterOpener).click();
        await page.locator(periodChoices).last().click({ timeout: 2000 });
        await page.locator(calendarDays).nth(25).click();
        await page.locator(calendarDays).nth(28).click();
        await page.locator(applyGrid).click();
        await page.locator(memberGrid).waitFor({ state: 'detached' });
        await page.keyboard.press('Escape');
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
      }
    });
    await scrollToBlock(page, TAG_BLOCK);
    await then?.(page);
  }, STATS_TAGGED);

/** Opens the detail of the tagged « Pizzeria » (Resto, Rallye), ready once it shows. */
const openTaggedExpense = async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  await page.locator('main a[href*="/operations/captures-tagged-"]', { hasText: 'Pizzeria' }).first().click();
  await page.locator('article').waitFor();
  await settle(page);
};

/**
 * The demo tags (`withTags`) and one more expense, « Fondue », written in two versions through the API: Resto, then Resto and Rallye; its history
 * with the second version unfolded, or (`restore`) the sheet to restore the first, deleted after the shot.
 */
const taggedHistory = (target: 'history' | 'restore'): Pick<Screen, 'reach' | 'leave'> => {
  let written: { id: string; title: string; date: string } | undefined;
  const tagged = withTags(async (page, demo) => {
    const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as {
      members: { id: string }[];
      tags: { id: string; type: string; name: string }[];
    };
    const [first, second, third] = group.members.map((member) => member.id);
    const tagOf = (name: string) => {
      const found = group.tags.find((tag) => tag.name === name);
      if (found === undefined) {
        throw new Error(`no demo tag named ${name}`);
      }
      return [found.type, found.id] as const;
    };
    const operation = { id: `captures-etiquettes-${crypto.randomUUID()}`, title: 'Fondue', date: '2026-11-29' };
    const entry = {
      version: 1,
      kind: 'expense',
      payer: second,
      total: 6_000,
      lines: [first, second, third].map((member) => ({ member, weight: 1 })),
    };
    await sendOperation(demo, {
      ...operation,
      revisionId: crypto.randomUUID(),
      author: second,
      recordedAt: '2026-11-29T19:40:00Z',
      tags: Object.fromEntries([tagOf('Resto')]),
      entry,
    });
    written = operation;
    await sendOperation(demo, {
      ...operation,
      revisionId: crypto.randomUUID(),
      author: first,
      recordedAt: '2026-11-30T08:05:00Z',
      tags: Object.fromEntries([tagOf('Resto'), tagOf('Rallye')]),
      entry,
    });
    await chooseFirstMember(page, demo);
    await page.goto(`${demo.appUrl}/g/${demo.token}/operations/${operation.id}/historique`);
    const card = target === 'history' ? 'first-child' : 'nth-child(2)';
    await page.locator(`main ol > li:${card} button`).first().click();
    await page.locator(`main ol > li:${card} button[aria-expanded="true"]`).waitFor();
    if (target === 'restore') {
      await page.locator('main ol > li:nth-child(2) button[aria-haspopup="dialog"]').click({ timeout: 2000 });
      await page.locator('dialog[open]').waitFor();
    }
    await settle(page);
  });
  return {
    reach: tagged.reach,
    leave: async (demo) => {
      if (written !== undefined) {
        await sendOperation(demo, { ...written, revisionId: crypto.randomUUID(), deleted: true });
        written = undefined;
      }
      await tagged.leave?.(demo);
    },
  };
};

/**
 * `withTags`, and a second toll carrying « Transport » alone, so that « Péage » preselects it while « Rallye » and « Vallée du Rhône et Drôme »,
 * carried by one toll only, are offered; the toll is deleted after the shot.
 */
const withTolls = (then: (page: Page, demo: Demo) => Promise<void>): Pick<Screen, 'reach' | 'leave'> => {
  const toll = { id: `captures-toll-${crypto.randomUUID()}`, title: 'Péage A6', date: '2026-11-20' };
  const tagged = withTags(async (page, demo) => {
    const group = (await (await fetch(`${demo.appUrl}/api/groups/${demo.token}`)).json()) as {
      members: { id: string }[];
      tags: { id: string; name: string }[];
    };
    const [first] = group.members.map((member) => member.id);
    const transport = group.tags.find((candidate) => candidate.name === 'Transport')?.id;
    await sendOperation(demo, {
      ...toll,
      revisionId: crypto.randomUUID(),
      tags: { category: transport },
      entry: { version: 1, kind: 'expense', payer: first, lines: [{ member: first, amount: 900 }] },
    });
    await then(page, demo);
  });
  return {
    reach: tagged.reach,
    leave: async (demo) => {
      await sendOperation(demo, { ...toll, revisionId: crypto.randomUUID(), deleted: true });
      await tagged.leave?.(demo);
    },
  };
};

// The row of the tags of the form, a group as the row of the emoji is, which says whether it is busy.
const tagsRow = 'form [role="group"]:not([aria-busy])';

/** The form of a new expense titled « Péage », its tags preselected and offered: absent before the form had them. */
const typeToll = async (page: Page, demo: Demo): Promise<void> => {
  await openNewExpense(page, demo);
  await page.locator('form input[type="text"]').first().fill('Péage');
  await page.locator('form input[inputmode="decimal"]').first().fill('23,40');
  await page.locator(tagsRow).locator('button[aria-pressed="true"]').first().waitFor({ timeout: 2000 });
};

/** Opens the screen of the group's tags from its line on the tab Le groupe, ready once the sections of its types are there. */
const openGroupTags = async (page: Page, demo: Demo): Promise<void> => {
  await openGroupTab(page, demo);
  await page.locator('main a[href$="/moi/groupe/etiquettes"]').click();
  await page.locator('main section h2').first().waitFor();
  await settle(page);
};

/** Opens the tag of « Catégorie » named `name` from the screen of the group's tags, ready once its keywords are there. */
const openTag = async (page: Page, demo: Demo, name: string): Promise<void> => {
  await openGroupTags(page, demo);
  await page.locator('main section ul a').filter({ hasText: name }).first().click();
  await page.locator('main [role="group"]').waitFor();
  await settle(page);
};

/** « Transport » opened, given keywords as a person types them, each saved before the next. */
const openTransport = async (page: Page, demo: Demo): Promise<void> => {
  await openTag(page, demo, 'Transport');
  for (const keyword of ['péage', 'essence', 'parking']) {
    await page.locator('main [role="group"] input').fill(keyword);
    await page.locator('main [role="group"] input').press('Enter');
    await page.locator('main [role="group"][aria-busy="false"]').waitFor();
  }
  await settle(page);
};

/** Opens the settings of the type at `index` by « … » on its head, ready once its slider is there. */
const openTypeSettings = async (page: Page, demo: Demo, index: number): Promise<void> => {
  await openGroupTags(page, demo);
  await page.locator('main section a[href*="/etiquettes/types/"]').nth(index).click();
  await page.locator('main input[type="range"]').waitFor();
  await settle(page);
};

/**
 * The screen to import an emoji, a picture with a background chosen and a name another emoji has typed, keywords as tags; nothing is sent, the
 * import held if it were.
 */
const openEmojiImport = async (page: Page, demo: Demo): Promise<void> => {
  await openGroupEmoji(page, demo);
  await page.route('**/api/groups/*/emoji', () => new Promise(() => undefined));
  await page.locator('header a[href$="/moi/groupe/emoji/nouveau"]').click();
  const picture = await drawnPng(page, DRAWN_EMOJI[0]?.[1] ?? '', '#cfe8f7');
  await page.locator('main input[type="file"]').setInputFiles({ name: 'canard.png', mimeType: 'image/png', buffer: picture });
  // The picture reduced renders the screen again: typed after it.
  await page.locator('main [role="group"][aria-busy="false"] img').waitFor();
  const name = page.locator('main form input[type="text"]').first();
  await name.fill('canard de BAIN');
  await page.locator('main form input[type="text"]').nth(1).fill('apéro,bain,');
  await page.locator('main [role="alert"]').last().waitFor();
};

/**
 * The first emoji of the group opened from its line, ready once its image is there; nothing sent from it, its deletion held if it were.
 */
const openEmoji = async (page: Page, demo: Demo): Promise<void> => {
  await openGroupEmoji(page, demo);
  await page.route('**/api/groups/*/emoji/*', (route) => (route.request().method() === 'GET' ? route.fallback() : new Promise(() => undefined)));
  await page.locator('main li a').first().click();
  await page.locator('main img').first().waitFor();
  await settle(page);
};

/** The question of the deletion of the first emoji of the group, used by three expenses and as the icon, its suggestions loaded. */
const askEmojiDeletion = async (page: Page, demo: Demo): Promise<void> => {
  await openEmoji(page, demo);
  // The deletion, with its bin: « Retirer ce groupe du téléphone », of the tab left under this screen, opens a sheet too.
  await page.locator('main button[aria-haspopup="dialog"]:has(svg)').click();
  await page.locator('dialog[open] [role="group"][aria-busy="false"]').waitFor();
  await settle(page);
};

// Other groups of the phone, beside the demo group: created by the open route, as an app creates one, with first names of the corpus and titles
// made up; an expense gives the first member a balance. Created again at each reach, the same body finding the same group.
const otherGroups = [
  { name: 'corse', title: 'Corse, juillet', icon: '☀️', archived: true },
  { name: 'coloc', title: 'Coloc des Lilas', icon: '🏠' },
  { name: 'ski', title: 'Ski à Morzine', icon: '🎿', owed: 4250 },
] as const;

/**
 * The sheet of my groups, opened from the title of the demo group, which the phone opened last; the other groups opened before it, as their first
 * member, one archived as the list keeps it; `unfold` shows the archived ones.
 */
const openGroupsSheet =
  (unfold = false) =>
  async (page: Page, demo: Demo): Promise<void> => {
    for (const group of otherGroups) {
      const token = `captures-other-group-${group.name}`.padEnd(40, '0');
      const members = [
        { id: 'm1', name: 'Agathe' },
        { id: 'm2', name: 'Basile' },
      ];
      const created = await page.request.put(`${demo.appUrl}/api/groups/${token}`, { data: { title: group.title, icon: group.icon, members } });
      if (!created.ok()) {
        throw new Error(`the group ${group.name} was not created: ${String(created.status())}`);
      }
      if ('owed' in group) {
        const entry = { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm2', amount: group.owed }] };
        const posted = await page.request.post(`${demo.appUrl}/api/groups/${token}/operations`, {
          data: { operations: [{ id: 'op1', revisionId: 'op1-r1', title: 'Forfaits', date: '2026-11-20', entry }] },
        });
        // Written the first time, a duplicate at the next reaches; refused, the row would say « À jour » without a word.
        const [result] = posted.ok() ? ((await posted.json()) as { results: { status: string }[] }).results : [];
        if (result?.status !== 'written' && result?.status !== 'duplicate') {
          throw new Error(`the expense of ${group.name} was not written: ${String(posted.status())} ${String(result?.status)}`);
        }
      }
      await chooseFirstMember(page, { ...demo, token });
      if ('archived' in group) {
        // The list of the phone's groups, `phoneGroupsKey` of `apps/app/src/storage/phoneGroups.ts`.
        await page.evaluate((archived) => {
          const list = JSON.parse(localStorage.getItem('la-pince:groups') ?? '{}') as { groups: { token: string; archived: boolean }[] };
          localStorage.setItem(
            'la-pince:groups',
            JSON.stringify({ ...list, groups: list.groups.map((entry) => ({ ...entry, archived: entry.token === archived || entry.archived })) }),
          );
        }, token);
      }
    }
    await chooseFirstMember(page, demo);
    await page.locator('header h1 button').click();
    await page.locator('dialog[open] ul').first().waitFor();
    if (unfold) {
      await page.locator('dialog[open] button[aria-expanded="false"]').click();
    }
  };

/** The demo group archived, opened again: its band on the screens of the menu. */
const openArchived = async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  // The list of the phone's groups, `phoneGroupsKey` of `apps/app/src/storage/phoneGroups.ts`.
  await page.evaluate((token) => {
    const list = JSON.parse(localStorage.getItem('la-pince:groups') ?? '{}') as { groups: { token: string; archived: boolean }[] };
    const groups = list.groups.map((entry) => (entry.token === token ? { ...entry, archived: true } : entry));
    localStorage.setItem('la-pince:groups', JSON.stringify({ ...list, groups }));
  }, demo.token);
  await page.reload();
  await page.locator(operationLink).first().waitFor();
  await settle(page);
};

/** A group of the phone whose link no longer works, without its copy (taken over from an older app), opened by `/`; the demo group known beside it. */
const openNotFound = async (page: Page, demo: Demo): Promise<void> => {
  await chooseFirstMember(page, demo);
  const gone = 'captures-group-whose-link-is-gone'.padEnd(40, '0');
  await page.evaluate((token) => {
    const list = JSON.parse(localStorage.getItem('la-pince:groups') ?? '{}') as { groups: unknown[] };
    localStorage.setItem('la-pince:groups', JSON.stringify({ ...list, groups: [{ token, archived: false, openedAt: Date.now() }, ...list.groups] }));
  }, gone);
  await page.goto(`${demo.appUrl}/`);
  await page.locator('main [role="alert"]').waitFor();
  await settle(page);
};

/** « Nouveau groupe » filled as on its mock-up: 🎿, the name, my first name, two first names as tags and a third typed without « + ». */
const fillNewGroup = async (page: Page, demo: Demo): Promise<void> => {
  await page.goto(`${demo.appUrl}/nouveau-groupe`);
  const form = page.locator('main form');
  await form.locator('button[aria-haspopup="dialog"]').click();
  // Searched once the catalog is loaded, which the sheet says by `aria-busy`.
  await page.locator('dialog[open] [aria-busy="true"]').waitFor({ state: 'detached' });
  await page.locator('dialog[open] input[type="search"]').fill('ski');
  await page.locator('dialog[open] button[aria-label="ski"]').first().click();
  await page
    .locator('dialog[open]')
    .waitFor({ state: 'detached' })
    .catch(() => undefined);
  const fields = form.locator('input[type="text"]');
  await fields.nth(0).fill('Ski à Morzine');
  await fields.nth(1).fill('Agathe');
  for (const name of ['Basile', 'Capucine']) {
    await fields.nth(2).fill(name);
    await fields.nth(2).press('Enter');
  }
  await fields.nth(2).fill('Gaspard');
  await settle(page);
};

/** Screens of the app, in the order of the board; a PR that adds a screen adds it here. */
export const screens: readonly Screen[] = [
  {
    name: 'coller-le-lien',
    label: 'Coller un lien',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.goto(`${demo.appUrl}/lien`);
      await page.locator('form').waitFor();
      await settle(page);
    },
  },
  {
    name: 'page-de-base-sombre',
    label: 'Page de base sans groupe, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto(`${demo.appUrl}/lien`);
      await page.locator('form').waitFor();
      await settle(page);
    },
  },
  {
    name: 'page-de-base-depuis-feuille',
    label: 'Page de base depuis « Mes groupes » : « Ajouter un groupe », retour au groupe',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await chooseFirstMember(page, demo);
      await page.locator('header h1 button').click();
      await page.locator('dialog[open] a[href="/lien"]').click();
      await page.locator('form').waitFor();
      await settle(page);
    },
  },
  {
    name: 'nouveau-groupe',
    label: 'Nouveau groupe, vide',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.goto(`${demo.appUrl}/nouveau-groupe`);
      await page.locator('main form').waitFor();
      await settle(page);
    },
  },
  { name: 'nouveau-groupe-rempli', label: 'Nouveau groupe, rempli : icône, prénoms en étiquettes', reach: fillNewGroup },
  {
    name: 'nouveau-groupe-sombre',
    label: 'Nouveau groupe, rempli, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await fillNewGroup(page, demo);
    },
  },
  {
    name: 'groupe-cree-invite',
    label: 'Groupe créé, ouvert en tant que le créateur : « Invite les autres »',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await fillNewGroup(page, demo);
      await page.locator('main form button[type="submit"]').click();
      await page.locator('dialog[open]').waitFor();
      await settle(page);
    },
  },
  {
    name: 'qui-je-suis',
    label: "Qui es-tu ?, grille des membres à l'arrivée",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.goto(`${demo.appUrl}/g/${demo.token}`);
      await page.getByRole('list').waitFor();
      await settle(page);
    },
  },
  {
    name: 'qui-je-suis-sombre',
    label: 'Qui es-tu ?, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto(`${demo.appUrl}/g/${demo.token}`);
      await page.getByRole('list').waitFor();
      await settle(page);
    },
  },
  { name: 'ajoute-toi', label: 'Ajoute-toi au groupe, depuis « Je ne suis pas dans la liste »', reach: (page, demo) => openJoin(page, demo) },
  {
    name: 'ajoute-toi-sombre',
    label: 'Ajoute-toi au groupe, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openJoin(page, demo);
    },
  },
  {
    name: 'profil-vierge',
    label: "Salut <prénom> !, après le choix d'un membre sans photo",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.goto(`${demo.appUrl}/g/${demo.token}`);
      // The third place of the grid, a member without a photo (`withPhoto` of `stack.ts`).
      await page.getByRole('list').getByRole('button').nth(2).click();
      await page.locator(arrivalForm).waitFor({ timeout: 5000 });
      await settle(page);
    },
  },
  {
    name: 'arrivee-notifications',
    label: "Recevoir les notifications ?, à l'arrivée sur un téléphone Android, l'offre d'installation déjà faite",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await asAndroidChromeOffered(page);
      await page.goto(`${demo.appUrl}/g/${demo.token}`);
      await page.getByRole('list').getByRole('button').first().click();
      await notificationsStep(page).waitFor();
      await settle(page);
    },
  },
  { name: 'groupe', label: 'Groupe, ses dépenses', reach: chooseFirstMember },
  { name: 'mes-groupes', label: 'Mes groupes, ouverte du titre : solde de chacun, archivés repliés', reach: openGroupsSheet() },
  { name: 'mes-groupes-archives', label: 'Mes groupes, archivés dépliés', reach: openGroupsSheet(true) },
  {
    name: 'mes-groupes-sombre',
    label: 'Mes groupes, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openGroupsSheet()(page, demo);
    },
  },
  {
    name: 'groupe-sombre',
    label: 'Ses dépenses, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await chooseFirstMember(page, demo);
    },
  },
  {
    name: 'groupe-icone',
    label: 'Ses dépenses, le groupe avec une icône, une dépense sans emoji en tête',
    ...withIcon(async (page, demo) => {
      await chooseFirstMember(page, demo);
    }, true),
  },
  {
    name: 'filtres-me-concerne',
    label: 'Filtre « Me concerne » : en-tête du résultat',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await chooseFirstMember(page, demo);
      await page.locator(filterPills).first().click();
      await page.locator(`${filterPills}[aria-pressed="true"]`).waitFor();
    },
  },
  {
    name: 'filtres-paye-par-moi',
    label: 'Moi comme payeur, choisi dans la feuille : en-tête du résultat',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openFilterSheet(page, demo);
      await pickMembers(page, 0, [0]);
      await page.locator(applyGrid).click();
      await page.locator('dialog[open] > div > button:last-child').click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    },
  },
  { name: 'filtres-feuille', label: 'Feuille des filtres', reach: fillFilterSheet },
  {
    name: 'filtres-feuille-sombre',
    label: 'Feuille des filtres, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await fillFilterSheet(page, demo);
    },
  },
  {
    name: 'filtres-choix',
    label: 'Choix des concernés',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openFilterSheet(page, demo);
      await pickMembers(page, 1, [0, 1]);
    },
  },
  { name: 'filtres-periode', label: 'Période : dates choisies, avec leur croix', reach: chosenDays },
  { name: 'filtres-calendrier', label: 'Calendrier de la période : du 3 au 16 novembre', reach: pickDays },
  {
    name: 'filtres-calendrier-sombre',
    label: 'Calendrier de la période, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await pickDays(page, demo);
    },
  },
  {
    name: 'filtres-periode-seule',
    label: 'Liste filtrée par « 30 jours » seul : résumé et en-tête',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));
      await openFilterSheet(page, demo);
      await page.locator(periodChoices).first().click({ timeout: 2000 });
      await page.locator('dialog[open] > div > button:last-child').click();
      await page.locator(filterSummary).waitFor();
    },
  },
  {
    name: 'liste-plus-d-un-an',
    label: 'Bas de la liste : les dépenses de plus d’un an',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      // The 12 months start on 30 November 2025: the corpus's first expense is older.
      await page.clock.setFixedTime(new Date('2026-11-29T12:00:00'));
      await chooseFirstMember(page, demo);
      await page.locator('main a[href*="/operations/"]').first().waitFor();
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
    },
  },
  { name: 'filtres-resume', label: 'Liste filtrée : résumé et en-tête', reach: filteredList },
  {
    name: 'filtres-resume-sombre',
    label: 'Liste filtrée, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await filteredList(page, demo);
    },
  },
  { name: 'filtres-supprimees-feuille', label: 'Feuille des filtres : supprimées « Avec »', reach: deletedList(1, { sheet: true }) },
  { name: 'filtres-etiquettes-ligne', label: 'Feuille des filtres : la ligne Étiquettes, Rallye choisie', ...taggedFilters('line') },
  { name: 'filtres-etiquettes-choix', label: 'Choix des étiquettes du filtre : Rallye choisie', ...taggedFilters('choice') },
  { name: 'filtres-etiquettes-choix-sombre', label: 'Choix des étiquettes du filtre, thème sombre', ...taggedFilters('choice', true) },
  { name: 'filtres-etiquettes-resume', label: 'Liste filtrée sur Rallye : résumé et en-tête', ...taggedFilters('list') },
  {
    name: 'liste-avec-supprimees',
    label: 'Liste avec les supprimées : barrées parmi les autres, en-tête « hors supprimées »',
    reach: deletedList(1),
  },
  { name: 'liste-seules-supprimees', label: 'Liste des seules supprimées : sans en-tête', reach: deletedList(2) },
  { name: 'liste-avec-supprimees-sombre', label: 'Liste avec les supprimées, thème sombre', reach: deletedList(1, { dark: true }) },
  { name: 'moi', label: 'Moi : ma fiche et ce téléphone', reach: openMe },
  { name: 'moi-fin', label: 'Moi, en bas : Sur ce téléphone', reach: openMeEnd },
  { name: 'groupe-archive', label: 'Groupe archivé ouvert : son bandeau', reach: openArchived },
  { name: 'groupe-introuvable-connu', label: 'Groupe du téléphone introuvable : Mes groupes et retrait', reach: openNotFound },
  { name: 'retrait-confirmation', label: 'Retirer ce groupe du téléphone : confirmation', reach: openRemoval() },
  { name: 'retrait-bloque', label: 'Retrait refusé : 2 saisies pas encore envoyées', reach: openRemoval(2) },
  {
    name: 'moi-sombre',
    label: 'Moi, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openMe(page, demo);
    },
  },
  {
    name: 'moi-theme-sombre-choisi',
    label: 'Moi, thème sombre choisi sur un téléphone en clair',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openMe(page, demo);
      await page.locator('input[type="radio"][value="dark"]').check();
    },
  },
  { name: 'moi-groupe', label: 'Le groupe', reach: openGroupTab },
  { name: 'moi-groupe-emoji', label: 'Le groupe, avec des emoji du groupe', ...withGroupEmoji(openGroupTab) },
  { name: 'emoji-du-groupe', label: 'Emoji du groupe : la liste', ...withGroupEmoji(openGroupEmoji) },
  {
    name: 'emoji-du-groupe-recherche',
    label: 'Emoji du groupe : recherche « tr »',
    ...withGroupEmoji(async (page, demo) => {
      await openGroupEmoji(page, demo);
      await page.locator('main input[type="search"]').fill('tr');
    }),
  },
  { name: 'emoji-import', label: "Import d'un emoji : fond non transparent, nom déjà pris, mots-clés", ...withGroupEmoji(openEmojiImport) },
  { name: 'moi-groupe-etiquettes', label: 'Le groupe, avec des étiquettes', ...withTags(openGroupTab) },
  { name: 'etiquettes-du-groupe', label: 'Étiquettes du groupe : le premier type déplié', ...withTags(openGroupTags) },
  { name: 'depense-etiquettes', label: 'Une dépense étiquetée : ses étiquettes sous la date', ...withTags(openTaggedExpense) },
  {
    name: 'depense-etiquettes-sombre',
    label: 'Une dépense étiquetée, thème sombre',
    ...withTags(async (page, demo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openTaggedExpense(page, demo);
    }),
  },
  {
    name: 'etiquettes-du-groupe-lieu',
    label: 'Étiquettes du groupe : un autre type déplié, ses archivées montrées',
    ...withTags(async (page, demo) => {
      await openGroupTags(page, demo);
      await page.locator('main section h2 button').nth(1).click();
      await page.locator('main section > div > button[aria-expanded]').click();
    }),
  },
  {
    name: 'etiquettes-du-groupe-recherche',
    label: 'Étiquettes du groupe : recherche « lac », une archivée',
    ...withTags(async (page, demo) => {
      await openGroupTags(page, demo);
      await page.locator('main input[type="search"]').fill('lac');
    }),
  },
  {
    name: 'etiquettes-du-groupe-ajout',
    label: 'Étiquettes du groupe : ajout en place, nom déjà pris',
    ...withTags(async (page, demo) => {
      await openGroupTags(page, demo);
      await page.route('**/api/groups/*/tags', () => new Promise(() => undefined));
      await page.locator('main section > div > button:not([aria-expanded])').first().click();
      await page.locator('main section input[type="text"]').fill('resto');
    }),
  },
  {
    name: 'etiquettes-du-groupe-sombre',
    label: 'Étiquettes du groupe, thème sombre',
    ...withTags(async (page, demo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openGroupTags(page, demo);
    }),
  },
  {
    name: 'type-reglages',
    label: "Réglages d'un type : nom, couleur parmi les autres types, aperçu, suppression",
    ...withTags((page, demo) => openTypeSettings(page, demo, 1)),
  },
  {
    name: 'type-reglages-sombre',
    label: "Réglages d'un type, thème sombre",
    ...withTags(async (page, demo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openTypeSettings(page, demo, 1);
    }),
  },
  {
    name: 'type-supprimer',
    label: "Suppression d'un type : ses étiquettes et ses dépenses",
    ...withTags(async (page, demo) => {
      await openTypeSettings(page, demo, 0);
      // The section of my page, hidden under every screen of the group, holds a dialog opener of its own.
      await page.locator('main button[aria-haspopup="dialog"]:visible').click();
      await page.locator('dialog[open] h2').waitFor();
    }),
  },
  {
    name: 'type-nouveau',
    label: 'Nouveau type : nom tapé, couleur de départ',
    ...withTags(async (page, demo) => {
      await openGroupTags(page, demo);
      // « Ajouter un type », the last button of the screen.
      await page.locator('main button:visible').last().click();
      await page.locator('main input[type="range"]').waitFor();
      await page.locator('main input[type="text"]').fill('Voyage');
      await settle(page);
    }),
  },
  {
    name: 'etiquette-renommer',
    label: 'Une étiquette renommée : le champ dans le bandeau, un nom déjà pris',
    ...withTags(async (page, demo) => {
      await openTransport(page, demo);
      await page.getByRole('button', { name: 'Renommer « Transport »' }).click();
      await page.getByRole('textbox', { name: 'Nom', exact: true }).fill('resto');
    }),
  },
  { name: 'etiquette-ouverte', label: 'Une étiquette ouverte : type, usage, mots-clés, archiver, supprimer', ...withTags(openTransport) },
  {
    name: 'etiquette-ouverte-archivee',
    label: 'Une étiquette archivée ouverte : désarchiver',
    ...withTags(async (page, demo) => {
      await openGroupTags(page, demo);
      await page.locator('main section > div > button[aria-expanded]').click();
      await page.locator('main section ul a').filter({ hasText: 'Livraison' }).click();
      await page.locator('main [role="group"]').waitFor();
    }),
  },
  {
    name: 'etiquette-supprimer',
    label: "Suppression d'une étiquette utilisée : les dépenses nommées",
    ...withTags(async (page, demo) => {
      await openTag(page, demo, 'Resto');
      // The section of my page, hidden under every screen of the group, holds a dialog opener of its own.
      await page.locator('main button[aria-haspopup="dialog"]:visible').click();
      await page.locator('dialog[open] h2').waitFor();
    }),
  },
  {
    name: 'etiquette-ouverte-sombre',
    label: 'Une étiquette ouverte, thème sombre',
    ...withTags(async (page, demo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openTransport(page, demo);
    }),
  },
  { name: 'emoji-ouvert', label: 'Un emoji du groupe ouvert : usage, mots-clés, remplacer, supprimer', ...withGroupEmoji(openEmoji, true) },
  {
    name: 'emoji-ouvert-sombre',
    label: 'Un emoji du groupe ouvert, thème sombre',
    ...withGroupEmoji(async (page, demo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openEmoji(page, demo);
    }, true),
  },
  { name: 'emoji-supprimer', label: "Suppression d'un emoji utilisé : rien de choisi d'avance", ...withGroupEmoji(askEmojiDeletion, true) },
  {
    name: 'emoji-supprimer-choisi',
    label: "Suppression d'un emoji utilisé : un remplaçant choisi",
    ...withGroupEmoji(async (page, demo) => {
      await askEmojiDeletion(page, demo);
      await page.locator('dialog[open] [role="group"] button').first().click();
      await page.locator('dialog[open] [role="group"] button[aria-pressed="true"]').waitFor();
    }, true),
  },
  {
    name: 'emoji-import-sombre',
    label: "Import d'un emoji, thème sombre",
    ...withGroupEmoji(async (page, demo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openEmojiImport(page, demo);
    }),
  },
  {
    name: 'icone-feuille',
    label: "Le groupe : choix de l'icône, une icône posée",
    ...withIcon(async (page, demo) => {
      await openGroupTab(page, demo);
      await page.locator('main button[aria-haspopup="dialog"]').first().click();
      await page.locator('dialog[open] section').nth(3).waitFor();
      await settle(page);
    }),
  },
  {
    name: 'notifications-desactivees',
    label: 'Notifications désactivées : l’interrupteur seul',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await fakePushService(page);
      await openNotifications()(page, demo);
    },
  },
  { name: 'notifications-activees', label: 'Notifications activées : l’interrupteur et les réglages', ...notificationsOn(false) },
  { name: 'notifications-activees-fin', label: 'Notifications activées, en bas : les remboursements', ...notificationsOn(true) },
  {
    name: 'notifications-bloquees',
    label: 'Notifications bloquées dans le navigateur',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.addInitScript(() => {
        Object.defineProperty(Notification, 'permission', { get: () => 'denied' });
      });
      await openNotifications('main p')(page, demo);
    },
  },
  {
    name: 'notifications-iphone',
    label: 'Notifications sur iPhone hors de l’écran d’accueil',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      // The offer to install made already, so that it does not cover my page; Safari offers no Push API outside the app of the home screen.
      await page.addInitScript(() => {
        localStorage.setItem('la-pince:install-offered', new Date().toISOString());
        Reflect.deleteProperty(window, 'PushManager');
      });
      await asIphone(page, 'safari18');
      await openNotifications('main p')(page, demo);
    },
  },
  {
    name: 'moi-groupe-sombre',
    label: 'Le groupe, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openGroupTab(page, demo);
    },
  },
  {
    name: 'moi-groupe-hors-ligne',
    label: 'Le groupe, hors ligne : commandes grisées',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openGroupTab(page, demo);
      await page.context().setOffline(true);
      await page.locator('main li:last-child > button:disabled').waitFor();
    },
  },
  { name: 'fiche-depuis-groupe', label: 'Fiche ouverte depuis Le groupe', reach: openSheetFromGroup },
  {
    name: 'renommage-ouvert',
    label: 'Renommer un membre sur sa fiche',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSheetFromGroup(page, demo);
      // Visible: the sheet of a photo, closed, has a title and a button too.
      await page.locator('main h2 + button:visible').first().click();
      await page.locator('main form input[type="text"]').waitFor();
    },
  },
  {
    name: 'fiche-photo-menu',
    label: "Pastille d'un membre avec photo : choisir ou retirer",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSheetFromGroup(page, demo);
      await page.locator(photoBadge).click();
      await page.locator('dialog[open]').waitFor();
    },
  },
  {
    name: 'fiche-photo-changee',
    label: 'Photo changée : bandeau « Annuler » de 15 s',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSheetFromGroup(page, demo);
      await changePhoto(page, demo);
    },
  },
  { name: 'ajout-membre', label: 'Nouveau membre, feuille ouverte', reach: openAddMember },
  { name: 'seuil-relance', label: 'Relance des remboursements : le seuil du groupe', reach: openRefundThreshold },
  {
    name: 'ajout-membre-photo',
    label: 'Nouveau membre, photo choisie',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openAddMember(page, demo);
      await page.locator('dialog[open] input[type="file"]').setInputFiles(await drawnPicture(page));
      await page.locator('dialog[open] button img').waitFor();
    },
  },
  {
    name: 'ajout-membre-sombre',
    label: 'Nouveau membre, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openAddMember(page, demo);
    },
  },
  {
    name: 'depense',
    label: 'Une dépense',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await chooseFirstMember(page, demo);
      await page.locator(operationLink).first().click();
      await page.locator('article').waitFor();
    },
  },
  {
    name: 'depense-suppression',
    label: 'Supprimer une dépense : la feuille',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await chooseFirstMember(page, demo);
      await page.locator(operationLink).first().click();
      // The only button of the detail, next to the link to edit; the one of the sheet is never touched.
      await page.locator('article > div button').last().click();
      await page.locator('dialog[open]').waitFor();
    },
  },
  { name: 'stats', label: 'Statistiques : chiffres clés et mois par mois', reach: openStats },
  {
    name: 'stats-sombre',
    label: 'Statistiques, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openStats(page, demo);
    },
  },
  {
    name: 'stats-soldes',
    label: 'Statistiques : les soldes dans le temps, ma courbe seule',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await scrollToBlock(page, BALANCES_BLOCK);
    },
  },
  {
    name: 'stats-soldes-sombre',
    label: 'Statistiques : les soldes dans le temps, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openStats(page, demo);
      await scrollToBlock(page, BALANCES_BLOCK);
    },
  },
  {
    name: 'stats-semaines',
    label: 'Statistiques : les soldes semaine par semaine, le curseur sur la dernière semaine',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await scrollToBlock(page, WEEKS_BLOCK);
    },
  },
  {
    name: 'stats-semaines-curseur',
    label: 'Statistiques : les soldes semaine par semaine, le curseur sur la semaine du 22 au 28 juin et son lien',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      // The 31st of the 53 weeks from Monday 24 November 2025.
      await statsBlock(page, WEEKS_BLOCK).locator('input[type="range"]').fill('30', { timeout: 2000 });
      await scrollToBlock(page, WEEKS_BLOCK);
    },
  },
  {
    name: 'stats-semaines-30-jours',
    label: 'Statistiques : les soldes semaine par semaine sous « 30 jours »',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo, async () => {
        await page.locator(filterOpener).click();
        await page.locator(periodChoices).first().click({ timeout: 2000 });
        await page.locator('dialog[open] > div > button:last-child').click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
      });
      await scrollToBlock(page, WEEKS_BLOCK);
    },
  },
  {
    name: 'stats-semaines-tout',
    label: 'Statistiques : les soldes semaine par semaine sous « Tout », plus de 53 semaines qui défilent, la dernière en vue',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo, async () => {
        // Seen from 1 March 2027: 67 weeks since the first operation of the demo group.
        await page.clock.setFixedTime(new Date('2027-03-01T12:00:00'));
        await page.locator(filterOpener).click();
        await page.locator(periodChoices).nth(2).click({ timeout: 2000 });
        await page.locator('dialog[open] > div > button:last-child').click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
      });
      await scrollToBlock(page, WEEKS_BLOCK);
    },
  },
  {
    name: 'stats-semaines-sombre',
    label: 'Statistiques : les soldes semaine par semaine, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openStats(page, demo);
      await scrollToBlock(page, WEEKS_BLOCK);
    },
  },
  {
    name: 'stats-soldes-touche',
    label: 'Statistiques : un jour touché sur la courbe, le 27 juin, ses soldes et le lien vers ses opérations',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await touchBalanceDay(page);
      await scrollToBlock(page, BALANCES_BLOCK);
    },
  },
  {
    name: 'stats-soldes-ajoutees',
    label: 'Statistiques : quatre courbes ajoutées à la mienne, le 27 juin touché',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await addCurves(page, ['Gaspard', 'Honorine', 'Firmin', 'Eulalie']);
      await touchBalanceDay(page);
      await scrollToBlock(page, BALANCES_BLOCK);
    },
  },
  {
    name: 'stats-soldes-ajoutees-sombre',
    label: 'Statistiques : quatre courbes ajoutées, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openStats(page, demo);
      await addCurves(page, ['Gaspard', 'Honorine', 'Firmin', 'Eulalie']);
      await scrollToBlock(page, BALANCES_BLOCK);
    },
  },
  {
    name: 'stats-soldes-grille',
    label: 'Statistiques : la grille « Ajouter » des courbes, quatre membres cochés, les autres indisponibles',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await addCurves(page, ['Gaspard', 'Honorine', 'Firmin', 'Eulalie'], { keepOpen: true });
    },
  },
  {
    name: 'stats-blocs',
    label: 'Statistiques : qui a payé, pour quelle part, et avec qui je partage le plus',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await scrollToBlock(page, PAID_BLOCK);
    },
  },
  {
    name: 'stats-tailles',
    label: 'Statistiques : avec qui je partage le plus et la taille des dépenses',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await scrollToBlock(page, PARTNERS_BLOCK);
    },
  },
  {
    name: 'stats-voir-tout',
    label: 'Statistiques : « Voir les N membres » déplié',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await statsBlock(page, PAID_BLOCK).locator('button[aria-expanded]').click({ timeout: 2000 });
      await scrollToBlock(page, PAID_BLOCK);
    },
  },
  {
    name: 'stats-sombre-blocs',
    label: 'Statistiques, thème sombre : blocs du bas',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openStats(page, demo);
      await scrollToBlock(page, PARTNERS_BLOCK);
    },
  },
  {
    name: 'stats-touche-mois',
    label: 'Statistiques : un mois touché, sa ligne de lecture et le lien vers ses dépenses',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      // June 2026, the seventh month from the first expense of the 12 months, in December 2025.
      await statsBlock(page, MONTHS_BLOCK).locator('button[aria-pressed]').nth(6).click({ timeout: 2000 });
      await scrollToBlock(page, MONTHS_BLOCK);
    },
  },
  {
    name: 'stats-touche-payeur',
    label: 'Statistiques : une ligne de « Qui a payé » touchée, ses montants au centime et le lien vers ses dépenses',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await statsBlock(page, PAID_BLOCK).locator('button[aria-pressed]').nth(1).click({ timeout: 2000 });
      await scrollToBlock(page, PAID_BLOCK);
    },
  },
  {
    name: 'stats-touche-partage',
    label: 'Statistiques : une ligne de « Avec qui je partage le plus » touchée, ses montants au centime et le lien vers nos dépenses en commun',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      await statsBlock(page, PARTNERS_BLOCK).locator('button[aria-pressed]').first().click({ timeout: 2000 });
      await scrollToBlock(page, PARTNERS_BLOCK);
    },
  },
  {
    name: 'stats-touche-tailles',
    label: 'Statistiques : une taille des dépenses touchée, sa ligne et son segment de la bande, et le lien vers ses dépenses',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStats(page, demo);
      // « Moins de 10 € »: the last block of the tab without tags, whose lower lines stay under the menu.
      await statsBlock(page, SIZES_BLOCK).locator('button[aria-pressed]').first().click({ timeout: 2000 });
      await scrollToBlock(page, SIZES_BLOCK);
    },
  },
  { name: 'stats-personne', label: 'Statistiques : choix de la personne', reach: openStatsPerson },
  { name: 'stats-autre', label: "Statistiques d'un autre membre", reach: openStatsOfOther },
  {
    name: 'stats-autre-blocs',
    label: "Statistiques d'un autre membre : ses blocs, à la troisième personne",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStatsOfOther(page, demo);
      await scrollToBlock(page, PAID_BLOCK);
    },
  },
  { name: 'stats-filtre', label: 'Statistiques sous « Me concerne » posé dans la liste : étiquettes', reach: openStatsFiltered },
  {
    name: 'stats-filtre-blocs',
    label: 'Statistiques sous « Me concerne » : blocs du bas',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openStatsFiltered(page, demo);
      await scrollToBlock(page, PARTNERS_BLOCK);
    },
  },
  { name: 'stats-etiquettes', label: 'Statistiques : par étiquette, dépenses du 26 au 29 novembre', ...openTagStats({}) },
  {
    name: 'stats-etiquettes-tout',
    label: 'Statistiques : par étiquette, sans filtre, « Sans catégorie » la plus grosse part',
    ...openTagStats({ days: false }),
  },
  {
    name: 'stats-etiquettes-feuille',
    label: 'Statistiques : par étiquette, la feuille « Répartir par »',
    ...openTagStats({}, async (page) => {
      await tagBlock(page).locator('button[aria-haspopup="dialog"]').click();
      await page.locator('dialog[open] ul button').first().waitFor();
    }),
  },
  {
    name: 'stats-etiquettes-lieu',
    label: 'Statistiques : par étiquette, le type Lieu choisi',
    ...openTagStats({}, async (page) => {
      await tagBlock(page).locator('button[aria-haspopup="dialog"]').click();
      await page.locator('dialog[open] ul button').nth(2).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
    }),
  },
  {
    name: 'stats-etiquettes-beaucoup',
    label: 'Statistiques : par étiquette, plus de six étiquettes dépliées',
    ...openTagStats({}, async (page) => {
      await tagBlock(page).locator('button[aria-expanded]').click();
      await tagBlock(page).locator('button[aria-expanded="true"]').scrollIntoViewIfNeeded();
    }),
  },
  {
    name: 'stats-touche-etiquette',
    label: 'Statistiques : par étiquette, une ligne touchée et le lien vers ses dépenses',
    ...openTagStats({}, async (page) => {
      await tagBlock(page).locator('button[aria-pressed]').first().click({ timeout: 2000 });
    }),
  },
  {
    name: 'stats-etiquettes-sombre',
    label: 'Statistiques : par étiquette, thème sombre',
    ...openTagStats({ dark: true }),
  },
  { name: 'soldes', label: 'Soldes', reach: openBalances },
  {
    name: 'soldes-sombre',
    label: 'Soldes, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openBalances(page, demo);
    },
  },
  { name: 'remboursements-suggeres', label: 'Remboursements suggérés', reach: openTransfers },
  { name: 'virement-paye', label: "« C'est payé » : ligne « Payé » et « Annuler »", reach: payFirstTransfer },
  {
    name: 'virement-paye-sombre',
    label: "« C'est payé », thème sombre",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await payFirstTransfer(page, demo);
    },
  },
  {
    name: 'remboursements-suggeres-sombre',
    label: 'Remboursements suggérés, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openTransfers(page, demo);
    },
  },
  {
    name: 'fiche-crediteur',
    label: 'Fiche de qui est en positif',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSheet(page, demo, 'first');
    },
  },
  {
    name: 'fiche-debiteur',
    label: 'Fiche de qui doit',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSheet(page, demo, 'last');
    },
  },
  {
    name: 'fiche-paye',
    label: "« C'est payé » sur une fiche, bandeau sans menu",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSheet(page, demo, 'last');
      await page.route('**/api/groups/*/operations', () => new Promise(() => undefined));
      await page.locator('main li button').first().click();
      await page.locator('main [role="status"]').waitFor();
    },
  },
  {
    name: 'fiche-debiteur-sombre',
    label: 'Fiche de qui doit, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openSheet(page, demo, 'last');
    },
  },
  { name: 'moi-moyens-vide', label: 'Ma fiche : aucun moyen de remboursement', reach: openMyMethods },
  { name: 'moyens-ajout', label: 'Ajouter un moyen : les six', reach: openAddMethod() },
  { name: 'moyens-wero', label: 'Ajouter un moyen : Wero', reach: openAddMethod(0) },
  { name: 'moyens-paypal', label: 'Ajouter un moyen : PayPal', reach: openAddMethod(1) },
  { name: 'moyens-virement-erreur', label: 'Ajouter un moyen : virement, IBAN invalide', reach: wrongIban },
  { name: 'moi-moyens', label: 'Ma fiche : trois moyens, par préférence', reach: withMethods(openMyMethods) },
  {
    name: 'moi-moyens-sombre',
    label: 'Ma fiche : trois moyens, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await withMethods(openMyMethods)(page, demo);
    },
  },
  { name: 'fiche-crediteur-moyens', label: 'Fiche de Gaspard : comment le rembourser', reach: openCreditorMethods() },
  { name: 'remboursements-suggeres-moyens', label: 'Remboursements suggérés : pastilles des moyens', reach: withMethods(openTransfers) },
  { name: 'rembourser-feuille', label: '« Rembourser Gaspard » : montant, moyens, « C’est payé »', reach: openPaySheet },
  {
    name: 'rembourser-feuille-sombre',
    label: '« Rembourser Gaspard », thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openPaySheet(page, demo);
    },
  },
  { name: 'moi-a-rembourser-moyens', label: 'Ma fiche : mes remboursements à faire, avec pastilles', reach: openMyLinesToPay },
  { name: 'moi-me-doivent', label: 'Ma fiche de créancier : « Demander » sur chaque ligne de « Me doivent »', reach: openOwedToMe },
  { name: 'demande-touchee', label: 'Notification de demande touchée : « Rembourser Gaspard »', reach: openTouchedRequest },
  { name: 'fiche-crediteur-moyens-modifier', label: 'Fiche de Gaspard : ses moyens à modifier', reach: openCreditorMethods(true) },
  { name: 'fiche-regle-avec', label: 'Fiche d’Isidore : « Règle avec » le groupe', reach: openSettlesWith('Isidore') },
  {
    name: 'regle-avec-feuille',
    label: '« Isidore règle avec » : grille à choix unique, Joséphine invitée grisée',
    reach: withSettlesWith({ Joséphine: 'Gaspard' }, openSettlesWithSheet),
  },
  {
    name: 'fiche-invite',
    label: 'Fiche d’Isidore, invité : règle avec moi',
    reach: withSettlesWith({ Isidore: 'Agathe' }, openSettlesWith('Isidore')),
  },
  { name: 'moi-regle-avec-designe', label: 'Ma fiche : Isidore règle avec moi', reach: withSettlesWith({ Isidore: 'Agathe' }, openMySettlesWith) },
  {
    name: 'remboursements-suggeres-invite',
    label: 'Remboursements suggérés : Isidore règle avec moi, sa carte après la mienne',
    reach: withSettlesWith({ Isidore: 'Agathe' }, openTransfersTop),
  },
  {
    name: 'remboursements-suggeres-invite-creancier',
    label: 'Remboursements suggérés : Joséphine, créancière, règle avec moi',
    reach: withSettlesWith({ Joséphine: 'Agathe' }, openTransfersTop),
  },
  {
    name: 'nouvelle-depense',
    label: 'Nouvelle dépense',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openNewExpense(page, demo);
      await page.locator('form input[type="text"]').first().fill('Pizzas');
      await page.locator('form input[inputmode="decimal"]').first().fill('26,00');
    },
  },
  {
    name: 'saisie-abandon',
    label: 'Nouvelle dépense fermée avec un titre tapé : la question avant d’abandonner',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openNewExpense(page, demo);
      await page.locator('form input[type="text"]').first().fill('Pizzas');
      // The cross, first in the band of a form.
      await page.locator('header button').first().click();
      await settle(page);
    },
  },
  ...[360, 320].map((width): Screen => ({
    name: `nouvelle-depense-${String(width)}`,
    label: `Nouvelle dépense, téléphone de ${String(width)} px`,
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.setViewportSize({ width, height: 640 });
      await openNewExpense(page, demo);
      await page.locator('form input[type="text"]').first().fill('Pizzas');
    },
  })),
  {
    name: 'type-remboursement-question',
    label: 'Nouvelle dépense : « Remboursement » touché, un titre et un montant déjà tapés',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openNewExpense(page, demo);
      await page.locator('form input[type="text"]').first().fill('Pizzas');
      await page.locator('form input[inputmode="decimal"]').first().fill('26,00');
      await chooseReimbursementType(page);
      await page.locator('dialog[open] > div > button').first().waitFor();
    },
  },
  {
    name: 'type-remboursement',
    label: 'Remboursement depuis son onglet, le montant repris',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openNewExpense(page, demo);
      await page.locator('form input[inputmode="decimal"]').first().fill('26,00');
      await chooseReimbursementType(page);
      await page.locator('form section button').first().waitFor();
    },
  },
  {
    name: 'ticket-preparation',
    label: 'Dépense avec ticket : la lecture se prépare, le lecteur téléchargé une fois',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      // The reader's files never come: the band stays on its download.
      await page.route('**/lecteur/**', () => new Promise(() => undefined));
      await chooseCaptures(page, demo, [pauletteOrder]);
      await page.locator('form section[aria-live="polite"] progress').waitFor();
    },
  },
  { name: 'ticket-lu', label: 'Dépense avec ticket : la commande lue remplit la dépense', reach: readReceipt },
  {
    name: 'ticket-montant-tape',
    label: 'Dépense avec ticket : un montant tapé autre que celui du ticket',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await readReceipt(page, demo);
      await page.locator('form input[inputmode="decimal"]').first().fill('60,00');
      await page.locator(`${readBand} button`).nth(1).waitFor();
    },
  },
  {
    name: 'ticket-deux-commandes',
    label: 'Dépense avec ticket : deux captures de deux commandes, la lecture en pause',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await chooseCaptures(page, demo, [pauletteOrder, nouillesOrder]);
      await page.locator('form section[role="alert"]').waitFor({ timeout: 60_000 });
    },
  },
  {
    name: 'ticket-non-valide',
    label: 'Dépense avec ticket : rien de reconnu sur la capture',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await chooseCaptures(page, demo, ['picture']);
      await page.locator('form section[role="alert"] button').waitFor({ timeout: 60_000 });
    },
  },
  {
    name: 'ticket-repartition',
    label: 'Dépense avec ticket : la répartition, les plats à attribuer',
    reach: (page, demo) => receiptSplit(page, demo),
  },
  {
    name: 'ticket-feuille-plat',
    label: "Dépense avec ticket : la feuille d'un plat, la ligne lue sur sa capture",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await receiptSplit(page, demo);
      await receiptItem(page, 1).click();
      await page.locator('dialog[open] ul button[aria-pressed]').nth(1).click();
      // The row cut out of the capture, which the sheet before did not have: absent there.
      await page.locator('dialog[open] svg[role="img"]').waitFor({ timeout: 2000 });
    },
  },
  { name: 'ticket-enregistree', label: 'Dépense avec ticket : enregistrée, son détail', ...savedReceipt() },
  {
    name: 'ticket-part-de-chacun',
    label: 'Dépense avec ticket : tout attribué, la part de chacun dépliée',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await receiptSplit(page, demo);
      await assignItem(page, 0, [0]);
      // « Part de chacun », which the split before did not have: absent there.
      await shareTheRest(page);
      await page.locator('form fieldset button[aria-expanded]').click({ timeout: 2000 });
      await page.locator('form fieldset ul[id] > li').last().scrollIntoViewIfNeeded();
    },
  },
  {
    name: 'ticket-prix-corrige',
    label: 'Dépense avec ticket : 6,00 € de trop, le prix corrigé dans la feuille du plat',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await receiptSplit(page, demo);
      await assignItem(page, 2, [1], '21,50');
      await receiptItem(page, 2).click();
      await page.locator('dialog[open] input[inputmode="decimal"]').fill('15,50');
      // What the amount typed makes of the total, which the sheet before did not say: absent there.
      await page.locator('dialog[open] p[aria-live]:not(:empty)').waitFor({ timeout: 2000 });
    },
  },
  {
    name: 'ticket-manque',
    label: 'Dépense avec ticket : un plat retiré, ce qui manque va au reste',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await receiptSplit(page, demo);
      await page.locator('form fieldset > ul[aria-label] > li').nth(4).locator(':scope > button').nth(1).click();
      await page.locator('form section[data-gap="false"]').waitFor();
    },
  },
  {
    name: 'saisie-etiquettes',
    label: 'Nouvelle dépense « Péage » : Transport choisie par l’app, Rallye et un lieu proposés',
    ...withTolls(typeToll),
  },
  {
    name: 'saisie-etiquettes-feuille',
    label: 'Nouvelle dépense : feuille des étiquettes, ouverte du « + », Rallye choisie',
    ...withTolls(async (page, demo) => {
      await typeToll(page, demo);
      await page.locator(`${tagsRow} > button[aria-haspopup="dialog"]`).click({ timeout: 2000 });
      // The tag the second type offers, first of its section: chosen by me.
      await page.locator('dialog[open] section').nth(1).locator('button').first().click();
      await page.locator('dialog[open] section').nth(1).locator('button[aria-pressed="true"]').waitFor();
    }),
  },
  {
    name: 'saisie-etiquettes-recherche',
    label: 'Nouvelle dépense : recherche « lac » dans la feuille des étiquettes, une archivée, et créer dans chaque type',
    ...withTolls(async (page, demo) => {
      await typeToll(page, demo);
      await page.locator(`${tagsRow} > button[aria-haspopup="dialog"]`).click({ timeout: 2000 });
      // The search of the sheet, which the sheet before did not have: absent there.
      await page.locator('dialog[open] input[type="search"]').fill('lac', { timeout: 2000 });
      await page.locator('dialog[open] ul button').first().waitFor();
    }),
  },
  {
    name: 'saisie-etiquettes-sombre',
    label: 'Nouvelle dépense « Péage », thème sombre',
    ...withTolls(async (page, demo) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await typeToll(page, demo);
    }),
  },
  {
    name: 'ticket-visionneuse',
    label: 'Dépense avec ticket : la visionneuse, capture 1 sur 2 et ses lignes lues',
    reach: (page, demo) => openViewer(page, demo, 1),
  },
  {
    name: 'ticket-visionneuse-capture-2',
    label: 'Dépense avec ticket : la visionneuse, capture 2 et la ligne déjà lue',
    reach: (page, demo) => openViewer(page, demo, 2),
  },
  {
    name: 'ticket-visionneuse-remise',
    label: 'Dépense avec ticket : la visionneuse, une remise lue',
    reach: (page, demo) => openViewer(page, demo, 2, undefined, pauletteBottomDiscounted),
  },
  {
    name: 'ticket-visionneuse-ecart',
    label: 'Dépense avec ticket : la visionneuse, un prix mal tapé, 6,00 € de trop',
    reach: (page, demo) => openViewer(page, demo, 1, () => assignItem(page, 2, [1], '21,50')),
  },
  {
    name: 'modifier-captures',
    label: 'Modifier une dépense avec ticket : le bandeau des deux captures gardées',
    ...keptExpense(),
  },
  {
    name: 'modifier-captures-visionneuse',
    label: 'Modifier une dépense avec ticket : la visionneuse, capture 2 et ses lignes lues',
    ...keptExpense({ rank: 2 }),
  },
  {
    name: 'modifier-captures-retrait',
    label: 'Modifier une dépense avec ticket : retirer la capture 2',
    ...keptExpense({ rank: 2, remove: true }),
  },
  {
    name: 'modifier-captures-hors-ligne',
    label: 'Modifier une dépense avec ticket : la capture 2 pas sur ce téléphone, hors ligne',
    ...keptExpense({ second: 'offline' }),
  },
  {
    name: 'modifier-captures-hors-ligne-visionneuse',
    label: 'Modifier une dépense avec ticket : la capture 2 hors ligne, dans la visionneuse',
    ...keptExpense({ second: 'offline', rank: 2 }),
  },
  {
    name: 'modifier-captures-perdue',
    label: 'Modifier une dépense avec ticket : la capture 2 introuvable depuis 20 minutes, à retirer',
    ...keptExpense({ second: 'lost', rank: 2 }),
  },
  {
    name: 'modifier-captures-ajout',
    label: 'Modifier une dépense avec ticket : la capture 2 ajoutée, lue sur la répartition, ses lignes nouvelles et le montant du ticket à prendre',
    ...keptExpense({ add: 'read' }),
  },
  {
    name: 'modifier-captures-ajout-perdue',
    label: 'Modifier une dépense avec ticket : ajouter une capture, la capture 2 perdue proposée au retrait avant',
    ...keptExpense({ second: 'lost', add: 'ask' }),
  },
  {
    name: 'ticket-visionneuse-retrait',
    label: 'Dépense avec ticket : retirer la capture 2 depuis la visionneuse',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openViewer(page, demo, 2);
      await page.locator('dialog[open] header button').last().click();
      await page.locator('dialog[open]').nth(1).locator('ul li').first().waitFor({ timeout: 2000 });
    },
  },
  {
    name: 'nouvelle-depense-sombre',
    label: 'Nouvelle dépense, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openNewExpense(page, demo);
    },
  },
  { name: 'emoji-feuille', label: "Choix de l'emoji : la feuille, pour « Bières »", reach: (page, demo) => openEmojiPicker(page, demo) },
  {
    name: 'emoji-feuille-sombre',
    label: "Choix de l'emoji : la feuille, thème sombre",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openEmojiPicker(page, demo);
    },
  },
  { name: 'emoji-recherche', label: "Choix de l'emoji : recherche « pi »", reach: (page, demo) => openEmojiPicker(page, demo, 'pi') },
  {
    name: 'payeur-feuille',
    label: '« Payé par », feuille des membres',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openNewExpense(page, demo);
      // The case that opens the sheet, which the form with the phone's own list before did not have: absent there.
      await page.locator(payerCase).click({ timeout: 2000 });
      await page.locator('dialog[open] ul button').first().waitFor();
    },
  },
  {
    name: 'payeurs-montants',
    label: '« Plusieurs payeurs » : qui a payé combien, le premier payant le reste',
    reach: severalPayers,
  },
  {
    name: 'payeurs-total-atteint',
    label: '« Plusieurs payeurs » : les autres font le total, le premier à 0,00 en rouge',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await severalPayers(page, demo, '124');
    },
  },
  {
    name: 'payeurs-resultat',
    label: 'Nouvelle dépense à deux payeurs : la case « Payé par » dit les deux, moi en dernier',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await severalPayers(page, demo);
      await page.locator('dialog[open] h2 + button').click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
    },
  },
  {
    name: 'depense-par-montants',
    label: 'Dépense par montants : avant, total en contrôle ; après, étape « Répartition », un montant tapé',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openNewExpense(page, demo);
      const mode = page.locator('form select:has(option[value="amounts"])');
      if ((await mode.count()) === 0 && (await page.locator('form select').count()) === 0) {
        // shortcut: the two steps, without the phone's list of modes; the branches below shoot the versions before.
        await splitFromForm(page);
        await typeAmounts(page, ['', '', '', '6,00']);
        return;
      }
      if ((await mode.count()) > 0) {
        await mode.selectOption('amounts');
        // Two more members, from the avatars offered below the lines.
        for (let added = 0; added < 2; added += 1) {
          await page.locator('form button[aria-pressed="false"]').first().click();
        }
      } else {
        // shortcut: the form before the full-screen one, with mode buttons; to remove once no compared version has it.
        await page.locator('fieldset button[aria-pressed]').nth(1).click();
      }
      // The control total, then the first lines: what is left shows.
      const amounts = page.locator('form input[inputmode="decimal"]');
      await amounts.nth(0).fill('26,00');
      await amounts.nth(1).fill('8,00');
      await amounts.nth(2).fill('6,00');
    },
  },
  {
    name: 'repartition-arrivee',
    label: 'Étape « Répartition » à l’arrivée : parts égales pour l’instant',
    reach: openSplitStep,
  },
  {
    name: 'repartition-depasse',
    label: 'Étape « Répartition » : les montants dépassent le total',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSplitStep(page, demo);
      await typeAmounts(page, ['30,00', '25,00', '', '12,00']);
    },
  },
  {
    name: 'repartition-reste',
    label: 'Étape « Répartition » : tout est tapé, il reste un montant à attribuer',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSplitStep(page, demo);
      await typeAmounts(page, ['14,90', '17,90', '12,50', '10,00']);
    },
  },
  {
    name: 'question-sans-montant',
    label: "« Ajouter » : deux personnes n'ont pas de montant",
    reach: (page, demo) => askedOf(page, demo, ['14,90']),
  },
  {
    name: 'question-reste',
    label: '« Ajouter » : chacun a un montant, il reste 4,70 € à attribuer',
    reach: (page, demo) => askedOf(page, demo, ['14,90', '17,90', '22,50']),
  },
  {
    name: 'question-plats',
    label: 'Dépense avec ticket, « Ajouter » : les plats à attribuer',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await receiptSplit(page, demo);
      await page.locator('header button[type="submit"]').click({ timeout: 2000 });
      await page.locator('dialog[open]').waitFor({ timeout: 2000 });
    },
  },
  {
    name: 'question-enregistree',
    label: '« Enregistrer à compléter » : le détail obtenu',
    ...savedToComplete(),
  },
  {
    name: 'repartition-reste-partage',
    label: 'Étape « Répartition » : « Partager à 4 » fait du reste un montant à part sans nom',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await splitOf(page, demo, { title: 'Burgers', total: '65,50' });
      await typeAmounts(page, ['14,90', '17,90', '12,50', '15,40']);
      await page.locator('form [role="tabpanel"] [aria-live] + button').click({ timeout: 2000 });
    },
  },
  {
    name: 'montant-a-part-feuille',
    label: 'Feuille « Montant à part » : bouteille de 28,00 pour trois des quatre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await splitOf(page, demo);
      await fillItemSheet(page, { label: 'Bouteille', amount: '28,00', members: [0, 1, 2], description: 'Côtes du Rhône, 75 cl' });
    },
  },
  { name: 'montant-a-part', label: 'Étape « Répartition » : la bouteille à part, le reste aux quatre, le total de chacun', reach: restoWithBottle },
  {
    name: 'montant-a-part-depasse',
    label: 'Étape « Répartition » : un montant à part qui dépasse le total',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await splitOf(page, demo, { title: 'Apéro', total: '20,00' });
      await fillItemSheet(page, { label: 'Planche', amount: '24,00', members: [0, 1] });
      await page.locator('dialog[open] button[type="submit"]').click();
    },
  },
  {
    name: 'montant-a-part-sans-personne',
    label: 'Étape « Répartition » : les membres d’un montant à part décochés, « Ajouter » tenté',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await splitOf(page, demo, { title: 'Apéro', total: '40,00' });
      await fillItemSheet(page, { label: 'Planche', amount: '12,00', members: [3] });
      await page.locator('dialog[open] button[type="submit"]').click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      // Back to the expense by the reminder, the first button of the step.
      await page.locator('form button[type="button"]').first().click();
      await page.locator('form section').waitFor();
      // The last member checked, the only one of the separate amount, unchecked: saving takes back to the split's step, the separate amount in error.
      // Under the buttons kept at the bottom of the screen: clicked without the pointer.
      await page.locator('form ul button[aria-pressed="true"]').nth(3).dispatchEvent('click');
      // Greyed by `aria-disabled`, which Playwright waits on: a person can still touch it.
      await page.locator(saveButton).click({ force: true });
      await page.locator('[role="tablist"]').waitFor();
    },
  },
  {
    name: 'remise-feuille',
    label: 'Feuille d’un montant à part basculée sur « Remise » : les quatre cochés par défaut, « 2,50 € de moins chacun »',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await splitOf(page, demo);
      await fillDiscountSheet(page, { label: 'Réduction étudiant', amount: '10,00' });
    },
  },
  {
    name: 'remise-pour-tous',
    label: 'Étape « Répartition » : 20,00 €, un code promo de 15,00 € pour les quatre, 5,00 € payés',
    reach: (page, demo) => pizzasWithDiscount(page, demo),
  },
  {
    name: 'remise-un-membre',
    label: 'Étape « Répartition » : 20,00 €, un code de 15,00 € pour le quatrième seul, à qui la dépense doit 10,00 €',
    reach: (page, demo) => pizzasWithDiscount(page, demo, [3]),
  },
  {
    name: 'remise-atteint-montant',
    label: 'Feuille « Remise » : une remise qui atteint le montant de la dépense, refusée',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await splitOf(page, demo, { title: 'Apéro', total: '20,00' });
      await fillDiscountSheet(page, { label: 'Bon d’achat', amount: '20,00' });
    },
  },
  {
    name: 'repartition-precisee-remise',
    label: 'Retour à la dépense : carte « Répartition précisée » avec le code promo',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await pizzasWithDiscount(page, demo);
      await page.goBack();
      await page.locator('form section').waitFor();
    },
  },
  {
    name: 'repartition-parts-virgule',
    label: 'Étape « Répartition », onglet « En parts » : une part et demie tapée',
    reach: (page, demo) => shoppingByShares(page, demo),
  },
  {
    name: 'repartition-parts-montant-a-part',
    label: 'Onglet « En parts » avec un montant à part : le reste en parts, le total de chacun',
    reach: (page, demo) => shoppingByShares(page, demo, true),
  },
  {
    name: 'repartition-precisee-montant-a-part',
    label: 'Retour à la dépense : carte « Répartition précisée » avec la bouteille',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await restoWithBottle(page, demo);
      await page.goBack();
      await page.locator('form section').waitFor();
    },
  },
  {
    name: 'repartition-parts',
    label: 'Étape « Répartition », onglet « En parts » : une personne compte double',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSplitStep(page, demo);
      await page.locator('[role="tab"]').nth(1).click();
      // The plus of the second line, its last button.
      await page.locator('form li').nth(1).locator('button').last().click();
    },
  },
  {
    name: 'repartition-precisee',
    label: 'Retour à la dépense : carte « Répartition précisée »',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSplitStep(page, demo);
      await typeAmounts(page, ['', '', '', '6,00']);
      await page.goBack();
      await page.locator('form section').waitFor();
    },
  },
  {
    name: 'modifier-depense',
    label: 'Modifier une dépense',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await chooseFirstMember(page, demo);
      await page.locator(operationLink).first().click();
      await page.locator('a[href$="/modifier"]').click();
      await page.locator('form').waitFor();
    },
  },
  { name: 'depense-version-2', label: 'Dépense en version 2 : montants à part', ...versionTwoExpense() },
  {
    name: 'modifier-depense-version-2',
    label: 'Modifier une dépense en version 2 à un payeur : ouverte, sa répartition précisée',
    ...versionTwoExpense({
      then: async (page) => {
        await page.locator('a[href$="/modifier"]').click();
        await page.locator('main form, main p').first().waitFor();
      },
    }),
  },
  {
    name: 'modifier-depense-deux-payeurs',
    label: 'Modifier une dépense à deux payeurs : ouverte, ses payeurs dans la case « Payé par »',
    ...versionTwoExpense({
      coPayer: true,
      then: async (page) => {
        await page.locator('a[href$="/modifier"]').click();
        await page.locator('main form, main p').first().waitFor();
      },
    }),
  },
  { name: 'depense-deux-payeurs', label: 'Dépense à deux payeurs : détail', ...versionTwoExpense({ coPayer: true }) },
  {
    name: 'depense-sombre',
    label: 'Dépense à deux payeurs : détail, thème sombre',
    ...versionTwoExpense({
      coPayer: true,
      then: async (page) => {
        await page.emulateMedia({ colorScheme: 'dark' });
      },
    }),
  },
  { name: 'historique', label: "Historique d'une dépense : trois versions, la deuxième dépliée", ...dinnerHistory() },
  { name: 'historique-sombre', label: "Historique d'une dépense, thème sombre", ...dinnerHistory({ dark: true }) },
  { name: 'historique-import', label: "Historique d'une dépense importée de Tricount", reach: openImportedHistory },
  { name: 'version', label: "Version 1 / 3 d'une dépense", ...dinnerHistory({ version: 1 }) },
  { name: 'version-sombre', label: "Version 1 / 3 d'une dépense, thème sombre", ...dinnerHistory({ dark: true, version: 1 }) },
  { name: 'version-supprimee', label: "Version 4 / 4 d'une dépense : sa suppression", ...dinnerHistory({ deleted: true, version: 4 }) },
  { name: 'restaurer-confirmer', label: 'Restaurer la version 1 ? sur la vue de la version', ...dinnerHistory({ restore: 'ask' }) },
  { name: 'restaurer-confirmer-sombre', label: 'Restaurer la version 1 ?, thème sombre', ...dinnerHistory({ dark: true, restore: 'ask' }) },
  { name: 'restauree', label: 'Historique après la restauration de la version 1, bandeau « Annuler »', ...dinnerHistory({ restore: 'done' }) },
  { name: 'restauree-sombre', label: 'Historique après la restauration, thème sombre', ...dinnerHistory({ dark: true, restore: 'done' }) },
  { name: 'supprimee-ouverte', label: "Détail d'une dépense supprimée", ...deletedPizzas() },
  { name: 'supprimee-ouverte-sombre', label: "Détail d'une dépense supprimée, thème sombre", ...deletedPizzas({ dark: true }) },
  { name: 'restaurer-supprimee', label: 'Restaurer « Pizzas » ? sur le détail de la supprimée', ...deletedPizzas({ restore: 'ask' }) },
  { name: 'supprimee-restauree', label: 'Détail après la restauration de la supprimée, bandeau « Annuler »', ...deletedPizzas({ restore: 'done' }) },
  { name: 'remboursement-detail', label: 'Un remboursement : détail', ...reimbursementDetail() },
  { name: 'revenu-detail', label: "Un revenu : détail, avec sa dépense d'origine", ...refundedExpense('detail') },
  { name: 'nouveau-revenu', label: 'Nouveau revenu : la dépense que son titre rappelle', ...refundedExpense('offers') },
  { name: 'nouveau-revenu-depense', label: "Nouveau revenu : dépense d'origine choisie", ...refundedExpense('chosen') },
  { name: 'nouveau-revenu-recherche', label: "Nouveau revenu : chercher la dépense d'origine", ...refundedExpense('search') },
  { name: 'revenu-modifier', label: 'Modifier un revenu', ...refundedExpense('modify') },
  { name: 'depense-rendue-suppression', label: 'Supprimer une dépense dont une partie a été rendue', ...refundedExpense('delete') },
  { name: 'depense-rendre-tout', label: "Dire qu'une dépense a été rendue : tout", ...refundedExpense('all') },
  { name: 'depense-rendre-partie', label: "Dire qu'une dépense a été rendue : une partie", ...refundedExpense('part') },
  { name: 'depense-rendue', label: 'Dépense dont une partie a été rendue : détail', ...refundedExpense('refunded') },
  { name: 'depense-rendue-liste', label: 'Dépense rendue en plusieurs fois : la liste des revenus', ...refundedExpense('several') },
  { name: 'revenu-liste', label: 'Liste : un revenu et sa dépense', ...refundedExpense('list') },
  { name: 'revenu-filtre', label: 'Feuille des filtres : les revenus seuls', ...refundedExpense('filter') },
  { name: 'revenu-supprime', label: 'Un revenu supprimé avec sa dépense : détail', ...refundedExpense('deleted') },
  { name: 'a-completer-liste', label: 'Liste : quatre dépenses à compléter et un revenu en attente', ...expenseToComplete('list') },
  { name: 'a-completer-liste-sombre', label: 'Liste : quatre dépenses à compléter, thème sombre', ...expenseToComplete('list', { dark: true }) },
  { name: 'a-completer-me-concerne', label: 'Liste mêlée sous « Me concerne » : en-tête', ...expenseToComplete('concerned') },
  { name: 'a-completer-recherche', label: 'Recherche qui ne garde que des dépenses à compléter : en-tête', ...expenseToComplete('searched') },
  { name: 'a-completer-filtre', label: 'Bandeau touché : « Me concerne » et « À compléter »', ...expenseToComplete('mine') },
  { name: 'a-completer-filtre-sombre', label: 'Bandeau touché, thème sombre', ...expenseToComplete('mine', { dark: true }) },
  { name: 'a-completer-groupe', label: '« À compléter » seul : tout le groupe', ...expenseToComplete('group') },
  { name: 'a-completer-groupe-etroit', label: '« À compléter » seul, sur 360 px de large', ...expenseToComplete('group', { narrow: true }) },
  { name: 'a-completer-liste-etroite', label: 'Liste et bandeau, sur 360 px de large', ...expenseToComplete('list', { narrow: true }) },
  { name: 'a-completer-stats', label: 'Statistiques sous « À compléter »', ...expenseToComplete('statistics') },
  { name: 'a-completer', label: 'Dépense à compléter, par montants : détail', ...expenseToComplete('left') },
  { name: 'a-completer-plats', label: 'Dépense à compléter, par plats : détail', ...expenseToComplete('dishes') },
  { name: 'a-completer-manquant', label: "Dépense à compléter, quelqu'un n'a rien pris : détail", ...expenseToComplete('missing') },
  { name: 'a-completer-reste', label: 'Dépense à compléter, il ne reste qu’un montant à partager : détail', ...expenseToComplete('rest') },
  { name: 'a-completer-partage', label: '« Partager à 3 » : ce que chacun aurait', ...expenseToComplete('share') },
  { name: 'a-completer-repartition', label: '« Compléter », par plats : répartition', ...expenseToComplete('splitDishes') },
  { name: 'a-completer-repartition-montants', label: '« Compléter », par montants : répartition', ...expenseToComplete('splitAmounts') },
  { name: 'a-completer-refus', label: 'Dépense à compléter, mon plat pris entre-temps : détail', ...expenseToComplete('refused') },
  { name: 'relancer', label: 'Dépense à compléter : « Relancer »', ...reminder() },
  { name: 'relancer-hors-ligne', label: '« Relancer » hors ligne', ...reminder({ offline: true }) },
  {
    name: 'relancer-injoignable',
    label: 'La seule personne à qui il manque quelque chose n’a pas les notifications',
    ...reminder({ unreachable: true }),
  },
  // After the ones above: nobody is reminded twice in a day.
  { name: 'relancee', label: '« Relancé » : rappel envoyé', ...reminder({ asked: true }) },
  { name: 'relancee-360', label: 'Rappel déjà envoyé, écran de 360 px', ...reminder({ narrow: true }) },
  { name: 'relancee-sombre', label: '« Relancé », thème sombre', ...reminder({ asked: true, dark: true }) },
  { name: 'a-completer-sombre', label: 'Dépense à compléter, par plats, thème sombre', ...expenseToComplete('dishes', { dark: true }) },
  { name: 'a-completer-revenu', label: 'Revenu en attente de sa dépense : détail', ...expenseToComplete('income') },
  { name: 'a-completer-historique', label: 'Historique : complétée, puis de nouveau à compléter', ...expenseToComplete('history') },
  { name: 'a-completer-restauration', label: 'Restaurer une version à compléter', ...expenseToComplete('restore') },
  { name: 'depense-egale', label: 'Dépense à parts égales : détail', ...equalExpense() },
  { name: 'depense-montants', label: 'Dépense en montants avec un montant à part : détail', ...amountsExpense() },
  { name: 'depense-remise', label: 'Dépense avec une remise pour moi seul : détail', ...discountExpense('detail') },
  { name: 'liste-remise', label: 'Liste : une remise qui dépasse ma part', ...discountExpense('list') },
  { name: 'historique-remise', label: "Historique d'une dépense : une remise ajoutée", ...discountExpense('history') },
  { name: 'repartition-remise', label: "Répartition d'une dépense avec une remise, rouverte", ...discountExpense('split') },
  { name: 'depense-description', label: 'Dépense dont les montants à part ont une description : détail', ...describedExpense('detail') },
  { name: 'historique-description', label: "Historique d'une dépense : des descriptions ajoutées, dépliée", ...describedExpense('history') },
  { name: 'historique-captures', label: "Historique d'une dépense : une version qui n'ajoute que des captures", ...capturesExpense('history') },
  { name: 'historique-etiquettes', label: "Historique d'une dépense : une version qui ajoute une étiquette, dépliée", ...taggedHistory('history') },
  { name: 'restaurer-etiquettes', label: 'Restaurer la version 1 ? sans son étiquette, depuis l’historique', ...taggedHistory('restore') },
  { name: 'restaurer-captures', label: 'Restaurer la version 1 ? sans ses captures, depuis l’historique', ...capturesExpense('restore') },
  {
    name: 'liste-deux-payeurs',
    label: 'Dépense à deux payeurs : liste',
    ...versionTwoExpense({
      coPayer: true,
      then: async (page) => {
        await page.getByRole('link', { name: 'Retour aux dépenses' }).click();
        const line = page.getByRole('link', { name: /^Dîner du samedi/ });
        await line.waitFor();
        // Away from the add button, which covers the bottom right of the list.
        await line.evaluate((element) => {
          element.scrollIntoView({ block: 'center' });
        });
      },
    }),
  },
  {
    name: 'nouveau-remboursement',
    label: 'Remboursement depuis les remboursements suggérés',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openTransfers(page, demo);
      await openReimbursement(page);
    },
  },
  {
    name: 'nouveau-remboursement-sombre',
    label: 'Remboursement, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openTransfers(page, demo);
      await openReimbursement(page);
    },
  },
  {
    name: 'nouveau-remboursement-320',
    label: 'Remboursement depuis les remboursements suggérés, téléphone de 320 px',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.setViewportSize({ width: 320, height: 640 });
      await openTransfers(page, demo);
      await openReimbursement(page);
    },
  },
  {
    name: 'remboursement-vers-depense-question',
    label: 'Remboursement : « Dépense » touché, qui reçoit déjà choisi',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openTransfers(page, demo);
      await openReimbursement(page);
      await page.locator('form section button').first().click({ timeout: 2000 });
      await page.locator('form input[inputmode="decimal"]').first().fill('26,00');
      // The tabs, which the page before did not have: absent there.
      await page.locator(typeTabs).first().click({ timeout: 2000 });
      await page.locator('dialog[open] > div > button').first().waitFor();
    },
  },
  {
    name: 'remboursement-depuis-fiche',
    label: 'Remboursement depuis la fiche de qui est en positif',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openSheet(page, demo, 'first');
      await openReimbursement(page);
    },
  },
  {
    name: 'installation-proposition',
    label: "Proposition d'installer l'app, à l'arrivée sur un téléphone",
    reach: (page, demo) => openOffer(page, demo),
  },
  {
    name: 'installation-proposition-sombre',
    label: 'Proposition, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openOffer(page, demo);
    },
  },
  { name: 'installation-bouton', label: 'Guide Android, 1 : le bouton « Installer »', reach: (page, demo) => openGuide(page, demo, true, 1) },
  {
    name: 'installation-bouton-fenetre',
    label: 'Guide Android, 2 : la fenêtre du navigateur',
    reach: (page, demo) => openGuide(page, demo, true, 2),
  },
  {
    name: 'installation-bouton-installee',
    label: "Guide Android, 3 : l'icône à toucher",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await openGuide(page, demo, true, 2, 0);
      // The home screen drawn, once the window is accepted.
      await page.locator(`${sheet} svg linearGradient`).waitFor({ state: 'attached' });
    },
  },
  {
    name: 'installation-bouton-sombre',
    label: 'Guide Android, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openGuide(page, demo, true, 1);
    },
  },
  { name: 'installation-menu', label: 'Guide de Chrome sans fenêtre, 1 : le menu ⋮', reach: (page, demo) => openGuide(page, demo, false, 1) },
  {
    name: 'installation-menu-entree',
    label: "Guide de Chrome sans fenêtre, 2 : « Installer l'application »",
    reach: (page, demo) => openGuide(page, demo, false, 2),
  },
  {
    name: 'installation-iphone-safari',
    label: 'Guide de Safari avant iOS 26, 1 : Partager dans la barre du bas',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari18', 1),
  },
  {
    name: 'installation-iphone-safari-defiler',
    label: 'Guide de Safari avant iOS 26, 2 : la feuille de partage',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari18', 2),
  },
  {
    name: 'installation-iphone-safari-ajouter',
    label: 'Guide de Safari avant iOS 26, 4 : « Ajouter »',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari18', 4),
  },
  {
    name: 'installation-iphone-safari-icone',
    label: "Guide de l'iPhone, dernière étape : l'icône à toucher",
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari18', 5),
  },
  {
    name: 'installation-iphone-26-choix',
    label: 'Guide de Safari 26, 1 : quelle barre',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari26', 1),
  },
  {
    name: 'installation-iphone-26-sombre',
    label: 'Guide de Safari 26, quelle barre, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openIphoneGuide(page, demo, 'safari26', 1);
    },
  },
  {
    name: 'installation-iphone-26-menu',
    label: 'Guide de Safari 26, barre compacte, 2 : « … »',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari26', 2),
  },
  {
    name: 'installation-iphone-26-partager',
    label: 'Guide de Safari 26, barre compacte, 3 : « Partager »',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari26', 3),
  },
  {
    name: 'installation-iphone-26-ajouter',
    label: 'Guide de Safari 26, 6 : « Ouvrir comme app web » et « Ajouter »',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari26', 6),
  },
  {
    name: 'installation-iphone-26-barre',
    label: 'Guide de Safari 26, barre avec Partager, 2 : Partager',
    reach: (page, demo) => openIphoneGuide(page, demo, 'safari26', 2, true),
  },
  {
    name: 'installation-iphone-chrome',
    label: "Guide de Chrome sur iPhone, 1 : Partager au bout de l'adresse",
    reach: (page, demo) => openIphoneGuide(page, demo, 'chrome', 1),
  },
  {
    name: 'installation-iphone-chrome-entree',
    label: "Guide de Chrome sur iPhone, 3 : « Ajouter à l'écran d'accueil »",
    reach: (page, demo) => openIphoneGuide(page, demo, 'chrome', 3),
  },
  {
    name: 'installation-firefox',
    label: 'Guide de Firefox sur Android, 1 : le menu ⋮',
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'firefox', 1),
  },
  {
    name: 'installation-firefox-plus',
    label: 'Guide de Firefox sur Android, 2 : « Plus »',
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'firefox', 2),
  },
  {
    name: 'installation-firefox-entree',
    label: "Guide de Firefox sur Android, 3 : « Ajouter l'application à l'écran d'accueil »",
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'firefox', 3),
  },
  {
    name: 'installation-firefox-ajouter',
    label: "Guide de Firefox sur Android, 4 : la fenêtre de l'écran d'accueil",
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'firefox', 4),
  },
  {
    name: 'installation-incapable',
    label: 'Navigateur qui ne sait pas installer : Chrome recommandé',
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'samsung', 0),
  },
  {
    name: 'installation-incapable-copie',
    label: 'Navigateur qui ne sait pas installer : lien copié',
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'samsung', 0, true),
  },
  {
    name: 'installation-incapable-sombre',
    label: 'Navigateur qui ne sait pas installer, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openOtherAndroidGuide(page, demo, 'samsung', 0);
    },
  },
  {
    name: 'installation-raccourci',
    label: 'Raccourci quand même, 1 : le menu',
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'samsung', 1),
  },
  {
    name: 'installation-raccourci-ajouter',
    label: 'Raccourci quand même, 3 : « Ajouter »',
    reach: (page, demo) => openOtherAndroidGuide(page, demo, 'samsung', 3),
  },
  {
    name: 'installation-profil',
    label: "Moi : l'entrée « Installer l'app », sur un téléphone",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await asAndroidChromeOffered(page);
      await openMe(page, demo);
    },
  },
  {
    name: 'installation-profil-sombre',
    label: "Moi : l'entrée « Installer l'app », thème sombre",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await asAndroidChromeOffered(page);
      await openMe(page, demo);
    },
  },
  {
    name: 'installation-sans-groupe',
    label: "Coller un lien : « Installer l'app », sur un téléphone",
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await asAndroidChromeOffered(page);
      await page.goto(`${demo.appUrl}/lien`);
      await page.locator('form').waitFor();
      await settle(page);
    },
  },
  { name: 'installation-integre', label: "Navigateur intégré d'Instagram : le bandeau", reach: (page, demo) => openInApp(page, demo) },
  { name: 'installation-integre-copie', label: 'Navigateur intégré : lien copié', reach: (page, demo) => openInApp(page, demo, true) },
  {
    name: 'installation-integre-sombre',
    label: 'Navigateur intégré, thème sombre',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await openInApp(page, demo);
    },
  },
  {
    name: 'groupe-introuvable',
    label: 'Groupe introuvable',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.goto(`${demo.appUrl}/g/${'x'.repeat(40)}`);
      // The way to another link, shown for an unknown group only (other errors offer to retry).
      await page.locator('a[href="/lien"]').waitFor();
    },
  },
  {
    name: 'lien-invalide',
    label: 'Lien invalide',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.goto(`${demo.appUrl}/g/court`);
      await page.locator('a[href="/lien"]').waitFor();
    },
  },
  {
    name: 'page-inexistante',
    label: 'Adresse inconnue',
    reach: async (page: Page, demo: Demo): Promise<void> => {
      await page.goto(`${demo.appUrl}/adresse-inconnue`);
      await page.locator('main p').waitFor();
    },
  },
];

/**
 * Journey filmed for the GIF of the install, on a phone's Chrome: the offer at the arrival, the guide, the browser's window accepted after 3 s, and
 * the icon to touch.
 */
export async function installJourney(page: Page, demo: Demo): Promise<void> {
  await asAndroidChrome(page, true, 3000);
  await page.goto(`${demo.appUrl}/g/${demo.token}`);
  await page.getByRole('list').waitFor();
  await page.locator(sheet).waitFor();
  await page.waitForTimeout(3000);
  await page.locator(`${sheet} button`).first().click();
  await page.waitForTimeout(4000);
  await page.locator(`${sheet} button`).last().click();
  // The window, then the icon to touch once accepted.
  await page.waitForTimeout(7500);
  await page.locator(`${sheet} button`).last().click();
  await page.waitForTimeout(800);
}

/**
 * Journey filmed for the GIF of an iPhone's guide: the offer at the arrival, then each step of the guide of `browser` long enough for its gesture to
 * play, through `steps` steps; Safari 26 keeps its compact bar, the default.
 */
export const iphoneJourney =
  (browser: Iphone, steps: number) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await asIphone(page, browser);
    await page.goto(`${demo.appUrl}/g/${demo.token}`);
    await page.getByRole('list').waitFor();
    await page.locator(sheet).waitFor();
    await page.waitForTimeout(2500);
    await page.locator(`${sheet} button`).first().click();
    for (let step = 1; step <= steps; step += 1) {
      await page.waitForTimeout(3600);
      await page.locator(`${sheet} button`).last().click();
    }
    await page.waitForTimeout(800);
  };

/**
 * Journey filmed for the GIF of an Android browser other than Chrome: the offer at the arrival, then Firefox's guide through its `steps` steps; or
 * the word of a browser that cannot install, its link copied, and the `steps` steps of its shortcut.
 */
export const otherAndroidJourney =
  (browser: OtherAndroid, steps: number) =>
  async (page: Page, demo: Demo): Promise<void> => {
    await asOtherAndroid(page, browser);
    await page.goto(`${demo.appUrl}/g/${demo.token}`);
    await page.getByRole('list').waitFor();
    await page.locator(sheet).waitFor({ timeout: 6000 });
    await page.waitForTimeout(2500);
    await page.locator(`${sheet} button`).first().click();
    if (browser === 'samsung') {
      await page.waitForTimeout(2500);
      await page.locator(`${sheet} a + div button`).click();
      await page.waitForTimeout(2000);
      await page.locator(`${sheet} button`).last().click();
    }
    for (let step = 1; step <= steps; step += 1) {
      await page.waitForTimeout(3600);
      await page.locator(`${sheet} button`).last().click();
    }
    await page.waitForTimeout(800);
  };

/**
 * Journey filmed for the GIF, on a phone: paste the link, say who I am, land on the group, filter it (« Me concerne », then the sheet: who paid,
 * an amount), open an expense and come back to the list still filtered, clear the filters, open an expense, the balances, their transfers with
 * one paid then undone, and a sheet, then add an expense.
 */
export async function journey(page: Page, demo: Demo): Promise<void> {
  await page.goto(`${demo.appUrl}/lien`);
  await page.waitForTimeout(600);
  await page.locator('form input').pressSequentially(`${demo.appUrl}/g/${demo.token}`, { delay: 15 });
  await page.waitForTimeout(400);
  await page.locator('form button[type="submit"]').click();
  await page.getByRole('list').waitFor();
  await page.waitForTimeout(1000);
  await page.getByRole('list').getByRole('button').first().click();
  await settle(page);
  await page.waitForTimeout(1500);
  await page.locator(filterPills).first().click();
  await page.waitForTimeout(1500);
  await page.locator(filterPills).first().click();
  await page.locator(filterOpener).click();
  await page.waitForTimeout(800);
  await pickMembers(page, 0, [1, 5]);
  await page.waitForTimeout(800);
  await page.locator(applyGrid).click();
  await page.waitForTimeout(600);
  await page.locator('dialog[open] input[inputmode="decimal"]').first().pressSequentially('20', { delay: 80 });
  await page.waitForTimeout(800);
  await page.locator('dialog[open] > div > button:last-child').click();
  await page.waitForTimeout(1500);
  await page.locator(operationLink).first().click();
  await page.waitForTimeout(1200);
  // The detail has no menu: its arrow leads back to the list.
  await page.locator(detailBack).click();
  await page.waitForTimeout(1500);
  // The cross beside the summary clears every filter.
  await page.locator(clearFilters).click();
  await page.waitForTimeout(1000);
  await page.locator(operationLink).first().click();
  await page.waitForTimeout(1500);
  await page.locator(detailBack).click();
  await page.locator(balancesTab).click();
  await page.waitForTimeout(2000);
  await page.locator(transfersLink).click();
  await page.waitForTimeout(1500);
  // A transfer paid, then undone: the demo group ends as it was.
  await page.locator('main li li button').first().click();
  await page.waitForTimeout(1800);
  await page.locator('main [role="status"] button').click();
  await page.waitForTimeout(1200);
  await page.locator(balancesTab).click();
  await page.waitForTimeout(800);
  await page.locator(memberLine).last().click();
  await page.waitForTimeout(1500);
  // Back to the balances by the sheet's arrow, then to the expenses by the menu.
  await page.locator('header a[href$="/soldes"]').click();
  await page.locator('nav a').first().click();
  await page.locator(newExpenseLink).click();
  await page.locator('form input[type="text"]').first().pressSequentially('Glaces', { delay: 40 });
  await page.locator('form input[inputmode="decimal"]').first().pressSequentially('12,60', { delay: 40 });
  await page.waitForTimeout(600);
  // Two more members in the grid, who I am being checked already.
  for (let added = 0; added < 2; added += 1) {
    await page.locator('form button[aria-pressed="false"]').first().click();
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  await page.locator(saveButton).click();
  await page.locator('article').waitFor();
  await page.waitForTimeout(2000);
}
