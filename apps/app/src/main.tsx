import './styles/global.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App.tsx';
import { followAppWindow } from './install/appWindow.ts';
import { captureInstallPrompt } from './install/platform.ts';
import { startTheme } from './screens/theme.ts';
import { migratePhoneGroups } from './storage/migratePhoneGroups.ts';
import { followReaderPreload } from './storage/readerPreload.ts';
import { createApiClient } from './sync/client.ts';
import { followRemovals } from './sync/removeGroup.ts';
import { followAppUpdates, watchAppVersion } from './update/appUpdate.ts';

captureInstallPrompt();
startTheme();
followAppUpdates();
followReaderPreload();
followAppWindow();
// Not fatal: what it did not take over, it takes over at the next start.
void migratePhoneGroups().catch(() => undefined);
const client = createApiClient(watchAppVersion(fetch));
followRemovals(client);

const root = document.getElementById('root');
if (root === null) {
  throw new Error('index.html has no #root');
}
createRoot(root).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
);
