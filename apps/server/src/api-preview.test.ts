import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

import type { Env } from './index.ts';

// An instance that serves the app, as a deployed one: `assets` as in `wrangler.production.example.jsonc`, over a page standing for the built app.
const ADMIN_TOKEN = 'admin-token-of-the-tests-0123456789';
const PAGE = '<!doctype html><html lang="fr"><head><title>La Pince</title></head><body><div id="root"></div></body></html>';
const directory = mkdtempSync(join(tmpdir(), 'la-pince-preview-'));
writeFileSync(join(directory, 'index.html'), PAGE);

const server = createTestHarness({
  workers: [
    {
      config: {
        name: 'la-pince-with-assets',
        main: 'src/index.ts',
        compatibility_date: '2026-11-01',
        assets: { directory, binding: 'ASSETS', not_found_handling: 'single-page-application', run_worker_first: ['/api/*', '/g/*'] },
        d1_databases: [{ binding: 'DB', database_name: 'la-pince', database_id: 'local', migrations_dir: 'drizzle' }],
        vars: { ADMIN_TOKEN },
      },
    },
  ],
});

const token = `preview-token-${'x'.repeat(32)}`;

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
  const created = await server.fetch('/api/admin/groups/preview', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify({ title: 'Trip <à> "Rome"', token, members: [{ id: 'alice', name: 'ALICE' }] }),
  });
  if (created.status !== 200) {
    throw new Error(`group not created: ${String(created.status)}`);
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

  // Last of the file: the table stays out of reach.
  it('is the page of the app untouched when D1 cannot be read', async () => {
    const { DB } = await server.getWorker<Env>().getEnv();
    await DB.exec('ALTER TABLE groups RENAME TO groups_out_of_reach');
    expect(await head(`/g/${token}`)).not.toContain('og:title');
  });
});
