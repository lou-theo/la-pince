import { APP_VERSION_HEADER } from '@la-pince/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';

// An instance published by the deployment script, which gives the Worker the version of the app it serves.
const ADMIN_TOKEN = 'admin-token-of-the-tests-0123456789';
const APP_VERSION = '47DEQpj8HBSa-_TImW-5JA';
const server = createTestHarness({
  workers: [{ configPath: './wrangler.jsonc', vars: { APP_VERSION }, secrets: { ADMIN_TOKEN } }],
});

beforeAll(async () => {
  await server.listen();
  await server.getWorker().applyD1Migrations('DB');
});

afterAll(async () => {
  await server.close();
});

const token = `version-token-${'x'.repeat(32)}`;

describe('the version of the app', () => {
  it('names it on every answer of the API, errors and photo routes included', async () => {
    const created = await server.fetch('/api/admin/groups/version', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      body: JSON.stringify({ title: 'Trip', token, members: [{ id: 'alice', name: 'ALICE' }] }),
    });
    expect(created.status).toBe(200);
    const answers = await Promise.all([
      server.fetch(`/api/groups/${token}`),
      server.fetch(`/api/groups/${token}/changes`),
      server.fetch(`/api/groups/${'z'.repeat(32)}`),
      server.fetch(`/api/groups/${token}/members/alice/photos/${'a'.repeat(22)}`),
      server.fetch('/api/no-such-route'),
    ]);
    expect(answers.map((answer) => [answer.status, answer.headers.get(APP_VERSION_HEADER)])).toStrictEqual([
      [200, APP_VERSION],
      [200, APP_VERSION],
      [404, APP_VERSION],
      [404, APP_VERSION],
      [404, APP_VERSION],
    ]);
  });
});
