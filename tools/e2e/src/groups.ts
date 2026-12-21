import type { GroupSpec } from './stack.ts';

/** Scenarios that change their group: each gets one per browser, so that no scenario sees another's writes. */
export const scenarios = [
  'offline',
  'refusal',
  'overwrite',
  'update',
  'restore',
  'settle',
  'undo',
  'declare',
  'members',
  'filters',
  'stats',
  'balances-future',
  'photos',
  'captures',
  'captures-edit',
  'captures-add',
  'split',
  'version2',
  'separate',
  'reopen',
  'discount',
  'discount-typed',
  'payers',
  'expense-type',
  'expense-to-reimbursement',
  'reimbursement-to-expense',
  'ticket',
  'ticket-viewer',
  'ticket-saving',
  'ticket-to-complete',
  'emoji',
  'group-emoji',
  'group-icon',
  'group-tags',
  'tags-history',
  'tags-entry',
  'tags-filters',
  'emoji-import',
  'emoji-open',
  'phone-groups',
  'removal',
  'removal-other',
  'removal-pending',
  'detail',
  'history',
  'history-captures',
  'version',
  'restoration',
  'round-trip',
  'deleted',
  'deleted-list',
  'deletion',
  'income',
  'to-complete',
  'answers',
  'complete',
  'reopened',
  'deleted-to-complete',
  'left-to-complete',
  'refused-answer',
  'remind',
  'income-form',
  'income-form-other',
  'given-back',
  'given-back-sheet',
  'sheet',
  'sheet-other',
  'archive',
  'archive-other',
  'base-page',
  'base-page-other',
  'creation-other',
  'methods',
  'pay-sheet',
  'guests',
  'guests-refusal',
  'arrival',
  'stats-tags',
  'tags-end-to-end',
] as const;
export type Scenario = (typeof scenarios)[number];
export const browsers = ['chromium', 'webkit'] as const;

// Tokens of groups that only live in the local D1 of a run.
export const tokenFor = (
  browser: string,
  scenario:
    | Scenario
    | 'budgets'
    | 'notifications'
    | 'notifications-arrival'
    | 'notifications-second'
    | 'notifications-settings'
    | 'notifications-settings-other'
    | 'notifications-refund'
    | 'install',
): string => `e2e-${browser}-${scenario}`.padEnd(40, '0');

/** The group the budgets are measured on: the corpus repeated 10 times, about 2,700 operations, each with two revisions. */
export const budgetGroup: GroupSpec = { token: tokenFor('chromium', 'budgets'), copies: 10, revised: true };

export const groups: readonly GroupSpec[] = [
  ...browsers.flatMap((browser) => scenarios.map((scenario) => ({ token: tokenFor(browser, scenario) }))),
  budgetGroup,
  // Notifications are tested on Chromium only (playwright.config.ts): their step at an arrival in two groups, their settings in two others, a
  // refund request in one.
  { token: tokenFor('chromium', 'notifications') },
  { token: tokenFor('chromium', 'notifications-arrival') },
  { token: tokenFor('chromium', 'notifications-second') },
  { token: tokenFor('chromium', 'notifications-settings') },
  { token: tokenFor('chromium', 'notifications-settings-other') },
  { token: tokenFor('chromium', 'notifications-refund') },
  // The offer to install: Android's guides on Chromium (`tests/install.spec.ts`, `tests/install-android.spec.ts`), the iPhone's on WebKit
  // (`tests/install-iphone.spec.ts`).
  { token: tokenFor('chromium', 'install') },
  { token: tokenFor('webkit', 'install') },
];
