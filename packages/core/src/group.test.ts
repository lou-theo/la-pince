import { describe, expect, it } from 'vitest';

import {
  adminGroupSchema,
  drawGroupToken,
  groupResponseSchema,
  groupTokenSchema,
  groupUpdateSchema,
  memberNameKey,
  memberUpdateSchema,
  newGroupSchema,
  newMemberSchema,
  photoChangeResponseSchema,
} from './group.ts';

const group = {
  title: 'Trip',
  members: [
    { id: 'alice', name: 'Alice' },
    { id: 'bob', name: 'Bob' },
  ],
};

describe('drawGroupToken', () => {
  it('writes 32 bytes in base64url without padding, a token the server accepts', () => {
    expect(drawGroupToken((bytes) => bytes.fill(0))).toBe('A'.repeat(43));
    // Each 6 bits of the bytes in turn, `-` and `_` standing for `+` and `/`, the last character holding the 4 bits left.
    expect(drawGroupToken((bytes) => bytes.fill(0xfb))).toBe(`${'-_v7'.repeat(10)}-_s`);
    expect(drawGroupToken((bytes) => bytes.fill(0xff))).toBe(`${'_'.repeat(42)}8`);
    const token = drawGroupToken();
    expect(groupTokenSchema.safeParse(token).success).toBe(true);
    expect(token).toHaveLength(43);
  });

  it('draws a new token each time from Web Crypto', () => {
    expect(new Set(Array.from({ length: 20 }, () => drawGroupToken())).size).toBe(20);
  });
});

describe('groupResponseSchema', () => {
  it('accepts a group with its title and its members', () => {
    expect(groupResponseSchema.parse(group)).toStrictEqual(group);
  });

  it.each([
    ['a group without members', { ...group, members: [] }],
    ['a member listed twice', { ...group, members: [...group.members, { id: 'alice', name: 'Alice again' }] }],
    ['a member without a name', { ...group, members: [{ id: 'alice', name: '' }] }],
    ['a name over 50 characters', { ...group, members: [{ id: 'alice', name: 'a'.repeat(51) }] }],
    ['a name with a lone surrogate', { ...group, members: [{ id: 'alice', name: 'Ali\uD800' }] }],
    ['an empty title', { ...group, title: '' }],
    ['a title over 100 characters', { ...group, title: 'a'.repeat(101) }],
  ])('rejects %s', (_, response) => {
    expect(groupResponseSchema.safeParse(response).success).toBe(false);
  });

  // Only what the app sends is trimmed and refused with a control character: a name stored by the import before still reads.
  it('accepts a name with spaces at its ends or a line break, as stored', () => {
    const stored = { title: ' Trip ', members: [{ id: 'alice', name: 'Alice\nB. ' }] };
    expect(groupResponseSchema.parse(stored)).toStrictEqual(stored);
  });

  // A newer server may send a field this version of the app does not know yet.
  it('drops a field it does not know, on the group or on a member', () => {
    const newer = { ...group, picture: 'x', members: group.members.map((member) => ({ ...member, picture: 'x' })) };
    expect(groupResponseSchema.parse(newer)).toStrictEqual(group);
  });

  it('keeps the picture of the preview, and reads one it cannot read as none', () => {
    const preview = { drawing: 1, source: 's'.repeat(22), version: 'v'.repeat(22) };
    expect(groupResponseSchema.parse({ ...group, preview })).toStrictEqual({ ...group, preview });
    expect(groupResponseSchema.parse({ ...group, preview: { ...preview, drawing: 0 } })).toStrictEqual({ ...group, preview: undefined });
  });

  it('keeps the threshold of the refunds, absent from a copy saved before it, and reads one it cannot read as none', () => {
    expect(groupResponseSchema.parse({ ...group, refundThreshold: 5001 })).toStrictEqual({ ...group, refundThreshold: 5001 });
    expect(groupResponseSchema.parse(group).refundThreshold).toBeUndefined();
    expect(groupResponseSchema.parse({ ...group, refundThreshold: 0 }).refundThreshold).toBeUndefined();
  });

  it('keeps the payment methods of a member and who it settles with', () => {
    const member = { id: 'gus', name: 'Gus', paymentMethods: [{ type: 'wero', phone: '0612345678' }], settlesWith: 'alice' };
    const withGuest = { ...group, members: [...group.members, member] };
    expect(groupResponseSchema.parse(withGuest)).toStrictEqual(withGuest);
  });

  // Each field of a member read on its own, so that a damaged one never makes the group unreadable, nor the copy saved on the phone erased.
  it('reads payment methods that are not a list, or a member to settle with that is no id, as none', () => {
    const damaged = { ...group, members: [{ id: 'alice', name: 'Alice', paymentMethods: 'wero', settlesWith: 'al ice' }] };
    expect(groupResponseSchema.parse(damaged)).toStrictEqual({
      ...group,
      members: [{ id: 'alice', name: 'Alice', paymentMethods: undefined, settlesWith: undefined }],
    });
  });

  it('keeps the photo of a member and the photos of the instance', () => {
    const withPhotos = { ...group, photos: true, members: [{ id: 'alice', name: 'Alice', photo: 'a'.repeat(22) }, group.members[1]] };
    expect(groupResponseSchema.parse(withPhotos)).toStrictEqual(withPhotos);
  });

  it('keeps the emoji of the group, and rejects one listed twice', () => {
    const emoji = [
      { id: 'raclette', name: 'Raclette', keywords: [], image: 'a'.repeat(22) },
      { id: 'old', name: 'Old', keywords: [], deleted: true, replacement: { group: 'raclette' } },
    ];
    expect(groupResponseSchema.parse({ ...group, photos: true, emoji })).toStrictEqual({ ...group, photos: true, emoji });
    expect(groupResponseSchema.safeParse({ ...group, emoji: [emoji[0], emoji[0]] }).success).toBe(false);
  });

  it('leaves out an emoji of the group it cannot read, keeping the group and the others', () => {
    const alive = { id: 'raclette', name: 'Raclette', keywords: [], image: 'a'.repeat(22) };
    const unreadable = [
      { id: 'pending', name: 'Pending', keywords: [] },
      { id: 'long', name: 'a'.repeat(51), keywords: [], image: 'a'.repeat(22) },
      { id: 'explicit', name: 'Explicit', keywords: [], image: 'a'.repeat(22), deleted: false },
      'not an object',
    ];
    expect(groupResponseSchema.parse({ ...group, emoji: [...unreadable, alive] })).toStrictEqual({ ...group, emoji: [alive] });
  });

  it('keeps the types of tag and the tags of the group, leaves out one it cannot read, and reads a copy saved before them', () => {
    const tagTypes = [{ id: 'category', name: 'Catégorie', hue: 215 }];
    const tags = [{ id: 'groceries', type: 'category', name: 'Courses', keywords: ['market'], archived: false }];
    expect(groupResponseSchema.parse({ ...group, tagTypes, tags })).toStrictEqual({ ...group, tagTypes, tags });
    expect(groupResponseSchema.parse({ ...group, tagTypes: [...tagTypes, { id: 'event', name: 'Event', hue: 400 }], tags: [] })).toStrictEqual({
      ...group,
      tagTypes,
      tags: [],
    });
    expect(groupResponseSchema.parse(group)).toStrictEqual(group);
  });

  it('keeps the icon of the group, and leaves out one of a kind it does not know rather than refusing the group', () => {
    expect(groupResponseSchema.parse({ ...group, icon: '🏔️' })).toStrictEqual({ ...group, icon: '🏔️' });
    expect(groupResponseSchema.parse({ ...group, icon: { group: 'chalet' } })).toStrictEqual({ ...group, icon: { group: 'chalet' } });
    expect(groupResponseSchema.parse({ ...group, icon: { image: 'x' } })).toStrictEqual({ ...group, icon: undefined });
  });

  it.each([
    ['a photo that is not a version', { ...group, members: [{ id: 'alice', name: 'Alice', photo: 'x' }] }],
    ['photos set to false', { ...group, photos: false }],
  ])('rejects %s', (_, response) => {
    expect(groupResponseSchema.safeParse(response).success).toBe(false);
  });
});

describe('photoChangeResponseSchema', () => {
  const undo = { version: 'a'.repeat(22), previous: null };

  it('reads the group and the undo of the change, which may be absent', () => {
    expect(photoChangeResponseSchema.parse({ ...group, undo })).toStrictEqual({ ...group, undo });
    expect(photoChangeResponseSchema.parse(group)).toStrictEqual(group);
  });

  it('rejects an undo that puts back the version it undoes', () => {
    expect(photoChangeResponseSchema.safeParse({ ...group, undo: { ...undo, previous: undo.version } }).success).toBe(false);
  });
});

describe('adminGroupSchema', () => {
  const token = 'a'.repeat(32);

  it('accepts a title, a link token and the members', () => {
    expect(adminGroupSchema.parse({ ...group, token })).toStrictEqual({ ...group, token });
  });

  it.each([
    ['a token shorter than 32 characters', { ...group, token: 'a'.repeat(31) }],
    ['a token with a character a link would encode', { ...group, token: `${'a'.repeat(31)}/` }],
    ['a member listed twice', { ...group, token, members: [...group.members, { id: 'bob', name: 'Bob again' }] }],
    ['no token', group],
    ['an unknown field', { ...group, token, picture: 'x' }],
    ['an unknown field on a member', { ...group, token, members: [{ id: 'alice', name: 'Alice', picture: 'x' }] }],
    ['a photo on a member, which changes by its own routes', { ...group, token, members: [{ id: 'alice', name: 'Alice', photo: 'a'.repeat(22) }] }],
    ['photos', { ...group, token, photos: true }],
  ])('rejects %s', (_, request) => {
    expect(adminGroupSchema.safeParse(request).success).toBe(false);
  });
});

// What a person types in the app: spaces at both ends removed before the bounds are checked, a control character refused anywhere.
describe('groupUpdateSchema', () => {
  it('trims the title before judging it', () => {
    expect(groupUpdateSchema.parse({ title: `  ${'a'.repeat(100)}\n` })).toStrictEqual({ title: 'a'.repeat(100) });
  });

  it('takes the icon alone, an emoji of the group, or `null` that removes it', () => {
    expect(groupUpdateSchema.parse({ icon: '🏔️' })).toStrictEqual({ icon: '🏔️' });
    expect(groupUpdateSchema.parse({ title: 'Trip', icon: { group: 'chalet' } })).toStrictEqual({ title: 'Trip', icon: { group: 'chalet' } });
    expect(groupUpdateSchema.parse({ icon: null })).toStrictEqual({ icon: null });
  });

  it.each([
    ['a title of spaces only', { title: '   ' }],
    ['a title over 100 characters once trimmed', { title: ` ${'a'.repeat(101)} ` }],
    ['a line break inside the title', { title: 'Trip\nto the sea' }],
    ['a tab inside the title', { title: 'Trip\tto the sea' }],
    ['a lone surrogate', { title: 'Trip\uD800' }],
    ['an unknown field', { title: 'Trip', members: [] }],
    ['nothing to change', {}],
    ['an icon that is not an emoji', { icon: 'Trip' }],
    ['a threshold of nothing', { refundThreshold: 0 }],
    ['a threshold below zero', { refundThreshold: -5000 }],
    ['a threshold that is not whole cents', { refundThreshold: 50.5 }],
    ['a threshold above the cap of an amount', { refundThreshold: 10_000_000_000 }],
    ['a threshold in euros', { refundThreshold: '50' }],
  ])('rejects %s', (_, request) => {
    expect(groupUpdateSchema.safeParse(request).success).toBe(false);
  });

  it('takes the threshold of the refunds alone, from one cent to the cap of an amount', () => {
    for (const refundThreshold of [1, 5001, 9_999_999_999]) {
      expect(groupUpdateSchema.parse({ refundThreshold })).toStrictEqual({ refundThreshold });
    }
  });
});

describe('newMemberSchema', () => {
  it('takes the id drawn by the phone and the trimmed name', () => {
    expect(newMemberSchema.parse({ id: 'm-42', name: ' Chloé ' })).toStrictEqual({ id: 'm-42', name: 'Chloé' });
  });

  // Built with a zero-width joiner, and with tag characters for the flag of a region.
  it.each(['Chloé 👩‍🍳', 'Chloé 🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}'])(
    'keeps an emoji built from several characters: %s',
    (name) => {
      expect(newMemberSchema.parse({ id: 'm42', name }).name).toBe(name);
    },
  );

  it.each([
    ['no id', { name: 'Chloé' }],
    ['an id a link would encode', { id: 'm/42', name: 'Chloé' }],
    ['an empty name once trimmed', { id: 'm42', name: ' \t ' }],
    ['a name over 50 characters', { id: 'm42', name: 'a'.repeat(51) }],
    ['a control character', { id: 'm42', name: 'Chlo\u0000é' }],
    ['only characters a screen does not draw', { id: 'm42', name: '\u200B\u200D\u3164 ' }],
    ['an unknown field', { id: 'm42', name: 'Chloé', picture: 'x' }],
  ])('rejects %s', (_, request) => {
    expect(newMemberSchema.safeParse(request).success).toBe(false);
  });
});

describe('newGroupSchema', () => {
  const created = { title: 'Trip', members: [{ id: 'm1', name: 'Chloé' }] };
  const many = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `m${String(index)}`, name: `Member ${String(index)}` }));

  it('takes the trimmed title, the members in their order and an emoji as the icon', () => {
    expect(newGroupSchema.parse({ title: ' Trip\n', icon: '🏔️', members: [{ id: 'm1', name: ' Chloé ' }, ...group.members] })).toStrictEqual({
      title: 'Trip',
      icon: '🏔️',
      members: [{ id: 'm1', name: 'Chloé' }, ...group.members],
    });
  });

  it('takes a group without icon, and up to 100 members', () => {
    expect(newGroupSchema.parse(created)).toStrictEqual(created);
    expect(newGroupSchema.parse({ title: 'Trip', members: many(100) }).members).toHaveLength(100);
  });

  it.each([
    ['no member, the one who creates it missing', { title: 'Trip', members: [] }],
    ['101 members', { title: 'Trip', members: many(101) }],
    ['a title of spaces only', { ...created, title: '  ' }],
    ['a title over 100 characters', { ...created, title: 'a'.repeat(101) }],
    ['a line break inside the title', { ...created, title: 'Trip\nto the sea' }],
    ['an empty name', { ...created, members: [{ id: 'm1', name: ' ' }] }],
    ['a name over 50 characters', { ...created, members: [{ id: 'm1', name: 'a'.repeat(51) }] }],
    ['an id given twice', { ...created, members: [...created.members, { id: 'm1', name: 'Paul' }] }],
    ['a name given twice, with other case, accents and spaces', { ...created, members: [...created.members, { id: 'm2', name: ' CHLOE' }] }],
    ['an emoji of the group as the icon', { ...created, icon: { group: 'chalet' } }],
    ['an icon that is not an emoji', { ...created, icon: 'Trip' }],
    ['the token in the body', { ...created, token: 'a'.repeat(32) }],
    ['photos', { ...created, photos: true }],
    ['an unknown field on a member', { ...created, members: [{ id: 'm1', name: 'Chloé', photo: 'a'.repeat(22) }] }],
  ])('rejects %s', (_, request) => {
    expect(newGroupSchema.safeParse(request).success).toBe(false);
  });
});

describe('memberUpdateSchema', () => {
  it('takes a trimmed name', () => {
    expect(memberUpdateSchema.parse({ name: 'Basile ' })).toStrictEqual({ name: 'Basile' });
  });

  it('takes payment methods, an empty list, a member to settle with or null', () => {
    const paymentMethods = [{ type: 'wero', phone: '0612345678' }];
    expect(memberUpdateSchema.parse({ paymentMethods })).toStrictEqual({ paymentMethods });
    expect(memberUpdateSchema.parse({ paymentMethods: [] })).toStrictEqual({ paymentMethods: [] });
    expect(memberUpdateSchema.parse({ settlesWith: 'alice' })).toStrictEqual({ settlesWith: 'alice' });
    expect(memberUpdateSchema.parse({ settlesWith: null })).toStrictEqual({ settlesWith: null });
  });

  it.each([
    ['nothing to change', {}],
    ['an empty name', { name: '' }],
    ['a control character', { name: 'Ba\u007Fsile' }],
    ['an unknown field', { name: 'Basile', id: 'other' }],
    ['a payment method refused', { paymentMethods: [{ type: 'wero', phone: '12' }] }],
    ['a list that is not one', { paymentMethods: null }],
    ['a member id a link would encode', { settlesWith: 'al ice' }],
  ])('rejects %s', (_, request) => {
    expect(memberUpdateSchema.safeParse(request).success).toBe(false);
  });
});

describe('memberNameKey', () => {
  it.each([
    ['the case', 'Élodie', 'éLODIE'],
    ['an accent typed as one character or as a letter and its mark', '\u00C9lodie', 'E\u0301lodie'],
    ['the accents', 'Élodie Lefèvre', 'elodie lefevre'],
    ['a cedilla and a diaeresis', 'François Zoë', 'Francois Zoe'],
    ['spaces at the ends', ' Paul\t', 'paul'],
    ['characters a screen does not draw', 'Pa\u200Bul\u200D\uFE0F', 'paul'],
  ])('leaves out %s', (_, a, b) => {
    expect(memberNameKey(a)).toBe(memberNameKey(b));
  });

  it.each([
    ['another letter', 'Paul', 'Pauline'],
    ['a space inside', 'Jean Paul', 'JeanPaul'],
    ['a mark that makes another letter outside the Latin script', '\u304B', '\u304C'],
    ['the mark of a keycap', '1\uFE0F\u20E3', '1'],
  ])('tells names apart by %s', (_, a, b) => {
    expect(memberNameKey(a)).not.toBe(memberNameKey(b));
  });
});
