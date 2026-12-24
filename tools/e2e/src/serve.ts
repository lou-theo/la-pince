import { readFile, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';

import { APP_VERSION_HEADER } from '@la-pince/core';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  // The French data of the reader of tickets, served compressed as they are.
  '.gz': 'application/gzip',
};

/** The file a request path names inside the build, or `index.html` for a route of the app. */
export function fileFor(dist: string, path: string): string {
  // Normalized from the root, a path cannot climb out of the build.
  const relative = normalize(`/${decodeURIComponent(path.split('?', 1)[0] ?? '')}`);
  return join(dist, extname(relative) === '' ? 'index.html' : relative);
}

/** How long to wait before answering: `e2e-delay=<ms>` in the query, for a test to slow down a request the service worker sends, which routes miss. */
export function delayFor(path: string): number {
  const asked = new URLSearchParams(path.split('?', 2)[1] ?? '').get('e2e-delay');
  const ms = asked === null ? 0 : Number(asked);
  return Number.isInteger(ms) && ms > 0 ? ms : 0;
}

/**
 * Serves the built app as the host will, files read from disk at each request (a test changes the service worker under a running server), and
 * passes `/api` to the Worker once `beforeApi` is done. Gives the address it listens on. `version` replaces the one the Worker answers with, for a
 * build the Worker does not know: the app would reload itself on a version other than its own.
 */
export async function serveApp(
  dist: string,
  apiUrl: string,
  beforeApi: () => Promise<void>,
  version?: string,
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = request.url ?? '/';
      if (path.startsWith('/api/')) {
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
          chunks.push(chunk as Buffer);
        }
        await beforeApi();
        const answer = await fetch(new URL(path, apiUrl), {
          method: request.method ?? 'GET',
          headers: { 'Content-Type': request.headers['content-type'] ?? 'application/json' },
          ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
        });
        // The headers the app depends on: a photo's cache rules and its type, which the browser must not guess, and the version of the app.
        const relayed = Object.fromEntries(
          ['cache-control', 'x-content-type-options', APP_VERSION_HEADER].flatMap((name) => {
            const value = name === APP_VERSION_HEADER && version !== undefined ? version : answer.headers.get(name);
            return value === null ? [] : [[name, value]];
          }),
        );
        response.writeHead(answer.status, { 'Content-Type': answer.headers.get('content-type') ?? 'application/json', ...relayed });
        response.end(Buffer.from(await answer.arrayBuffer()));
        return;
      }
      const file = fileFor(dist, path);
      const delay = delayFor(path);
      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
      if (
        !(await stat(file).then(
          (info) => info.isFile(),
          () => false,
        ))
      ) {
        response.writeHead(404).end();
        return;
      }
      // Revalidated at each request, as a host serves a new build.
      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
      response.end(await readFile(file));
    })().catch((error: unknown) => {
      // Failed after the answer started: cut it, rather than throw in the process that runs the whole suite.
      if (response.headersSent) {
        response.destroy();
      } else {
        response.writeHead(502).end(String(error));
      }
    });
  });
  // `localhost` resolves to ::1 first in Playwright's Docker image (CI), where Node's fetch still dials 127.0.0.1: the address the tests' own requests reach.
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The app server did not say where it listens');
  }
  return {
    // `localhost`, a secure context where the service worker registers.
    url: `http://localhost:${String(address.port)}`,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        }),
      ),
  };
}
