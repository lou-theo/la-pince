import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { apiErrorSchema, groupResponseSchema, MAX_PREVIEW_BYTES, PREVIEW_HEIGHT, PREVIEW_WIDTH } from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';

// An instance that serves the app, as a deployed one: `assets` as in `wrangler.production.example.jsonc`, over a page standing for the built app, with
// the KV of the photos, which holds the pictures of the groups.
const ADMIN_TOKEN = 'admin-token-of-the-tests-0123456789';
const PAGE = '<!doctype html><html lang="fr"><head><title>La Pince</title></head><body><div id="root"></div></body></html>';
const directory = mkdtempSync(join(tmpdir(), 'la-pince-preview-'));
writeFileSync(join(directory, 'index.html'), PAGE);
// The picture of every group, standing for `apercu.png`.
const COMMON = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
writeFileSync(join(directory, 'apercu.png'), COMMON);

const server = createTestHarness({
  workers: [
    {
      config: {
        name: 'la-pince-with-assets',
        main: 'src/index.ts',
        compatibility_date: '2026-11-01',
        assets: { directory, binding: 'ASSETS', not_found_handling: 'single-page-application', run_worker_first: ['/api/*', '/g/*'] },
        d1_databases: [{ binding: 'DB', database_name: 'la-pince', database_id: 'local', migrations_dir: 'drizzle' }],
        kv_namespaces: [{ binding: 'PHOTOS', id: 'local' }],
        vars: { ADMIN_TOKEN },
      },
    },
  ],
});

const token = `preview-token-${'x'.repeat(32)}`;
// A group of its own for the pictures, so that the one above keeps the common picture.
const pictured = `pictured-token-${'x'.repeat(32)}`;

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
  const created = await server.fetch('/api/admin/groups/preview', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify({ title: 'Trip <à> "Rome"', token, members: [{ id: 'alice', name: 'ALICE' }] }),
  });
  const pictures = await server.fetch('/api/admin/groups/pictured', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify({ title: 'Pictured', token: pictured, members: [{ id: 'alice', name: 'ALICE' }] }),
  });
  if (created.status !== 200 || pictures.status !== 200) {
    throw new Error(`groups not created: ${String(created.status)}, ${String(pictures.status)}`);
  }
});

afterAll(async () => {
  await server.close();
});

const head = async (path: string): Promise<string> => {
  const response = await server.fetch(path);
  expect(response.status).toBe(200);
  const page = await response.text();
  expect(page).toContain('<div id="root"></div>');
  return page.slice(0, page.indexOf('</head>'));
};

const word = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

/** A synthetic PNG of that size (CRC left at 0, not checked), told apart from another by `seed`, of `length` bytes in all. */
const png = (width: number, height: number, seed = 0, length = 100) => {
  const start = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...word(width), ...word(height), 8, 6, 0, 0, 0];
  const end = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
  return new Uint8Array([...start, seed, ...Array.from({ length: length - start.length - end.length - 1 }, () => 0), ...end]);
};

const source = { drawing: '1', source: 's'.repeat(22) };
const sendPreview = (bytes: Uint8Array, query: Record<string, string> = source, type = 'image/png', to = pictured) =>
  server.fetch(`/api/groups/${to}/preview?${new URLSearchParams(query).toString()}`, {
    method: 'PUT',
    headers: { 'Content-Type': type },
    body: bytes,
  });

describe('the picture of a group link', () => {
  it('is kept under a new version at each picture sent, the group answered naming it, and served to anyone with the link', async () => {
    const first = await sendPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT, 1));
    expect(first.status).toBe(200);
    const { preview } = groupResponseSchema.parse(await first.json());
    expect(preview).toMatchObject({ drawing: 1, source: source.source });
    const served = await server.fetch(`/api/previews/${preview?.version ?? 'none'}`);
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/png');
    expect(served.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(new Uint8Array(await served.arrayBuffer())).toStrictEqual(png(PREVIEW_WIDTH, PREVIEW_HEIGHT, 1));

    const second = await sendPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT, 2), { drawing: '2', source: 't'.repeat(22) });
    const replaced = groupResponseSchema.parse(await second.json()).preview;
    expect(replaced).toMatchObject({ drawing: 2, source: 't'.repeat(22) });
    expect(replaced?.version).not.toBe(preview?.version);
    expect(groupResponseSchema.parse(await (await server.fetch(`/api/groups/${pictured}`)).json()).preview).toStrictEqual(replaced);
    // The picture replaced is deleted once the answer is sent, its address then giving the picture of every group, which no cache keeps.
    await expect
      .poll(async () => new Uint8Array(await (await server.fetch(`/api/previews/${preview?.version ?? 'none'}`)).arrayBuffer()))
      .toStrictEqual(COMMON);
    const common = await server.fetch(`/api/previews/${preview?.version ?? 'none'}`);
    expect(common.headers.get('Cache-Control')).toBe('no-store');
    expect(common.headers.get('Content-Type')).toBe('image/png');
  });

  it('writes nothing for a picture drawn from what the group already shows', async () => {
    const sent = groupResponseSchema.parse(
      await (await sendPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT, 3), { drawing: '3', source: 'u'.repeat(22) })).json(),
    );
    const again = await sendPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT, 4), { drawing: '3', source: 'u'.repeat(22) });
    expect(again.status).toBe(200);
    expect(groupResponseSchema.parse(await again.json()).preview).toStrictEqual(sent.preview);
    const served = await server.fetch(`/api/previews/${sent.preview?.version ?? 'none'}`);
    expect(new Uint8Array(await served.arrayBuffer())).toStrictEqual(png(PREVIEW_WIDTH, PREVIEW_HEIGHT, 3));
  });

  it.each([
    ['of another size', png(PREVIEW_WIDTH, PREVIEW_HEIGHT - 1), source, 'image/png'],
    ['too heavy', png(PREVIEW_WIDTH, PREVIEW_HEIGHT, 0, MAX_PREVIEW_BYTES + 1), source, 'image/png'],
    ['of another type', png(PREVIEW_WIDTH, PREVIEW_HEIGHT), source, 'image/jpeg'],
    ['without its drawing', png(PREVIEW_WIDTH, PREVIEW_HEIGHT), { source: source.source }, 'image/png'],
    ['with a source of another form', png(PREVIEW_WIDTH, PREVIEW_HEIGHT), { ...source, source: 'x' }, 'image/png'],
  ])('refuses a picture %s', async (_, bytes, query, type) => {
    const response = await sendPreview(bytes, query, type);
    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(await response.json()).error).toBe('invalid_request');
  });

  it('answers group_not_found for a link that names no group', async () => {
    const unknown = `unknown-token-${'z'.repeat(32)}`;
    expect((await sendPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT), source, 'image/png', unknown)).status).toBe(404);
  });

  it.each([['a'.repeat(22)], ['not-a-version']])('gives the picture of every group for a version it does not hold: %s', async (version) => {
    const response = await server.fetch(`/api/previews/${version}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(new Uint8Array(await response.arrayBuffer())).toStrictEqual(COMMON);
  });
});

describe('the page of a group link', () => {
  it.each([`/g/${token}`, `/g/${token}/depenses/x`])('names the group for link previews at %s, its title escaped', async (path) => {
    expect((await server.fetch(path)).headers.get('ETag')).toBeNull();
    const page = await head(path);
    expect(page).toContain('<meta property="og:title" content="Trip &lt;à&gt; &quot;Rome&quot;" />');
    expect(page).toMatch(/<meta property="og:image" content="http:\/\/[^"]+\/apercu\.png" \/>/);
  });

  it.each([`/g/unknown-token-${'y'.repeat(32)}`, '/g/short', '/g/', '/'])('is the page of the app untouched at %s', async (path) => {
    expect(await head(path)).not.toContain('og:title');
  });

  it("points at the group's picture once a phone sent one", async () => {
    const response = await sendPreview(png(PREVIEW_WIDTH, PREVIEW_HEIGHT));
    const { preview } = groupResponseSchema.parse(await response.json());
    expect(await head(`/g/${pictured}`)).toMatch(
      new RegExp(`<meta property="og:image" content="http://[^"]+/api/previews/${preview?.version ?? 'none'}" />`),
    );
  });

  // Last of the file: the table stays out of reach.
  it('is the page of the app untouched when D1 cannot be read', async () => {
    const { DB } = await server.getWorker<Env>().getEnv();
    await DB.exec('ALTER TABLE groups RENAME TO groups_out_of_reach');
    expect(await head(`/g/${token}`)).not.toContain('og:title');
  });
});
