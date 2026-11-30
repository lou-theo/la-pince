import { groupResponseSchema } from '@la-pince/core';
import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { change } from '../testing/fake-server.ts';
import { openAsBruno, testGroup } from '../testing/group.ts';
import glyph from './EmojiGlyph.module.css';

const token = 'demo-token-of-the-operation-detail-tests';

/** What stands before the title of the detail: an emoji's characters or an image's address, and whether greyed as the default. */
const emojiBeforeTitle = (title: string) => {
  const cell = screen.getByRole('heading', { level: 2, name: title }).previousElementSibling;
  const shown = [...(cell?.querySelectorAll(`.${glyph.glyph ?? ''}, img`) ?? [])].map((element) =>
    element instanceof HTMLImageElement ? element.getAttribute('src') : element.textContent,
  );
  return { shown, faded: cell?.querySelector(`.${glyph.faded ?? ''}`) !== null };
};

describe('emoji of an operation opened', () => {
  const more = [
    change({ id: 'op-pizza', date: '2026-11-06', title: 'Pizzas', payer: 'm2', emoji: '🍕' }),
    change({ id: 'op-back', date: '2026-11-07', title: 'Rendu', payer: 'm2', lines: [['m1', 500]], kind: 'reimbursement' }),
  ];

  it('shows its emoji before its title, 🤝 for a reimbursement, the icon of the group greyed without one', async () => {
    const group = groupResponseSchema.parse({ ...testGroup, icon: '🏡' });
    await openAsBruno(token, '/operations/op-pizza', { more, group });
    expect(emojiBeforeTitle('Pizzas')).toStrictEqual({ shown: ['🍕'], faded: false });
    cleanup();
    await openAsBruno(token, '/operations/op-back', { more, group });
    expect(emojiBeforeTitle('Rendu')).toStrictEqual({ shown: ['🤝'], faded: false });
    cleanup();
    await openAsBruno(token, '/operations/op-shopping', { more, group });
    expect(emojiBeforeTitle('Courses')).toStrictEqual({ shown: ['🏡'], faded: true });
  });

  it('shows the mascot greyed in a group without an icon', async () => {
    await openAsBruno(token, '/operations/op-shopping');
    expect(emojiBeforeTitle('Courses')).toStrictEqual({ shown: ['/logo.svg'], faded: true });
  });
});
