import { paraglideVitePlugin } from '@inlang/paraglide-js';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import { readerFilesPlugin } from './scripts/readerFiles.ts';

// French only: the base locale, without cookie or URL detection.
const paraglide = () => paraglideVitePlugin({ project: './project.inlang', outdir: './src/i18n/paraglide', strategy: ['baseLocale'] });

export default defineConfig({
  plugins: [
    react(),
    paraglide(),
    readerFilesPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      // Written by hand, for its push and notificationclick handlers; it precaches the shell like a generated one (`src/sw/sw.ts`).
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      // The service worker is built apart, with its own instance of each plugin it needs.
      // The reader of tickets (`public/lecteur/`) stays out of the shell: preloaded apart, in the background (`src/storage/readerCache.ts`). The
      // picture of link previews (`apercu.png`) only serves the robots that draw them.
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        globIgnores: ['lecteur/**', 'apercu.png'],
        buildPlugins: { vite: [paraglide()] },
      },
      manifest: {
        name: 'La Pince',
        short_name: 'La Pince',
        lang: 'fr',
        start_url: '/',
        display: 'standalone',
        background_color: '#f6f1e9',
        // Chrome paints Android's navigation bar with it, one color whatever the theme, kept by the installed app until Chrome updates it: the dark
        // theme's bottom menu, which it continues, rather than a bright band under a dark page (docs/decisions/logo-et-couleurs.md).
        theme_color: '#26322b',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
          // Android crops home screen icons to the launcher's shape: without these, Chrome sets the rounded square on a white disc.
          { src: '/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  server: {
    // `wrangler dev` of apps/server.
    proxy: { '/api': 'http://localhost:8787' },
  },
});
