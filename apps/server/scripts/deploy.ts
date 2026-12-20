// Publishes the Worker of an instance with the version of the app it serves, computed from the build (`appVersionOf`): every answer of the API then
// names it, which tells a page left open that a new version is online. Run by `pnpm run deploy` from this package, once the app is built.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { exit } from 'node:process';

import { appVersionOf } from '@la-pince/core';

const version = await appVersionOf(readFileSync('../app/dist/sw.js'));
const { status, error } = spawnSync('wrangler', ['deploy', '--config', 'wrangler.production.jsonc', '--var', `APP_VERSION:${version}`], {
  stdio: 'inherit',
});
// Wrangler missing, or not started: told, rather than a silent failure.
if (error !== undefined) {
  throw error;
}
exit(status ?? 1);
