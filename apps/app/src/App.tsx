import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { Redirect, Route, Switch } from 'wouter';

import { m } from './i18n/paraglide/messages.js';
import { BasePage } from './screens/BasePage.tsx';
import { GroupScreen } from './screens/GroupScreen.tsx';
import layout from './screens/Layout.module.css';
import { Layout } from './screens/Layout.tsx';
import { type ListFilterMemory, ListFilterMemoryContext } from './screens/listFilterMemory.ts';
import { NewGroup } from './screens/NewGroup.tsx';
import { UpdateScreen } from './screens/UpdateScreen.tsx';
import { readLegacyLastGroup } from './storage/device.ts';
import { hasPhoneGroups, lastOpened, listPhoneGroups, subscribePhoneGroups } from './storage/phoneGroups.ts';
import type { ApiClient } from './sync/client.ts';
import { ApiClientContext } from './sync/context.ts';

/** Routes of the app; `/` goes back to the last group opened on this phone, or shows the base page, as `/lien` does; `/nouveau-groupe` creates one. */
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
            <BasePage />
          </Route>
          <Route path="/nouveau-groupe">
            <NewGroup />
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
        <UpdateScreen />
      </ListFilterMemoryContext>
    </ApiClientContext>
  );
}

function Home() {
  const groups = useSyncExternalStore(subscribePhoneGroups, listPhoneGroups);
  // Until the groups of an older app are taken over (`migratePhoneGroups.ts`), the last one it opened.
  const lastGroup = hasPhoneGroups() ? lastOpened(groups) : readLegacyLastGroup();
  return lastGroup === undefined ? <BasePage /> : <Redirect to={`/g/${lastGroup}`} replace />;
}
