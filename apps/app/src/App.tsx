import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { Redirect, Route, Switch } from 'wouter';

import { m } from './i18n/paraglide/messages.js';
import { GroupScreen } from './screens/GroupScreen.tsx';
import { InstallOffer } from './screens/InstallOffer.tsx';
import layout from './screens/Layout.module.css';
import { Layout } from './screens/Layout.tsx';
import { type ListFilterMemory, ListFilterMemoryContext } from './screens/listFilterMemory.ts';
import { PasteLink } from './screens/PasteLink.tsx';
import { readLegacyLastGroup } from './storage/device.ts';
import { hasPhoneGroups, lastOpened, listPhoneGroups, subscribePhoneGroups } from './storage/phoneGroups.ts';
import type { ApiClient } from './sync/client.ts';
import { ApiClientContext } from './sync/context.ts';

/** Routes of the app; `/` goes back to the last group opened on this phone, or asks for a link. */
export function App({ client }: { readonly client: ApiClient }): ReactNode {
  const [filters] = useState((): ListFilterMemory => new Map());
  return (
    <ApiClientContext value={client}>
      <ListFilterMemoryContext value={filters}>
        <Switch>
          <Route path="/">
            <Home />
          </Route>
          <Route path="/lien">
            <PasteLink />
            <InstallOffer />
          </Route>
          <Route path="/g/:token" nest>
            {({ token }) => <GroupScreen token={token} />}
          </Route>
          <Route>
            <Layout>
              <p className={layout.muted}>{m.not_found()}</p>
            </Layout>
          </Route>
        </Switch>
      </ListFilterMemoryContext>
    </ApiClientContext>
  );
}

function Home() {
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  // Until the groups of an older app are taken over (`migratePhoneGroups.ts`), the last one it opened.
  const lastGroup = hasPhoneGroups() ? lastOpened(groups) : readLegacyLastGroup();
  // Without a group, the phone is offered to install the app all the same.
  return lastGroup === undefined ? (
    <>
      <PasteLink />
      <InstallOffer />
    </>
  ) : (
    <Redirect to={`/g/${lastGroup}`} replace />
  );
}
