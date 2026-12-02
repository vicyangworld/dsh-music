import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { createState } from './domain.js';
import { openLocalStore } from './local-store.js';
import { createPlaygroundController, demoSeed } from './controller.js';
import { registerPlaygroundRoute } from './http.js';

// No network, no model, no music account or library access. Explicit host flag;
// opening the panel alone does not create a snapshot.
export function registerPlaygroundLocal(webServer, { storage, config = {} }) {
  const directory = join(storage.dataDir, 'playground-local');
  let store = null;
  const enabled = config.playground === true;
  const getStore = start => {
    if (store) return store;
    if (!start) {
      try { lstatSync(join(directory, 'state.json')); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }
    store = openLocalStore({ directory, ...(start ? { initialState: demoSeed(createState) } : {}) });
    return store;
  };
  const controller = createPlaygroundController({ enabled, getStore });
  const unregister = registerPlaygroundRoute(webServer, controller);
  return () => { try { unregister(); } finally { if (store) { store.close(); store = null; } } };
}
