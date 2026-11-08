import fs from 'node:fs';
import path from 'node:path';
import { STORE_DIR, STORE_FILE } from './config.ts';

export interface StoredConnection {
  accessToken: string;
  tokenType: string;
  expiresAt?: number;
  accountIds: string[];
  accountNames: string[];
  scopes: string[];
  connectedAt: string;
  refreshToken?: string;
  metaPages?: { id: string; name: string; accessToken: string; instagramId?: string; instagramUsername?: string }[];
}

export interface Store extends Partial<Record<'meta' | 'tiktok' | 'youtube' | 'threads' | 'instagram', StoredConnection>> {
  instagramAccounts?: Record<string, StoredConnection>;
  activeInstagramId?: string;
}

export function loadStore(): Store {
  let store: Store = {};
  try {
    store = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  } catch {}
  // Migrate the legacy single Instagram slot into the multi-account map.
  if (store.instagram) {
    const legacy = store.instagram;
    const key = legacy.accountIds[0];
    store.instagramAccounts = { ...(store.instagramAccounts || {}), [key]: legacy };
    store.activeInstagramId = store.activeInstagramId || key;
  }
  return store;
}

export function saveStore(store: Store) {
  fs.mkdirSync(STORE_DIR, { recursive: true });
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
}

const pendingStates = new Map<string, { platform: string; codeVerifier?: string; redirectUri: string }>();

// Persist in-flight OAuth states so `tsx watch` restarts don't kill a running flow.
const STATE_FILE = path.join(STORE_DIR, 'oauth-states.json');
function persistStates() {
  fs.mkdirSync(STORE_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(Object.fromEntries(pendingStates)));
}
export function rememberState(state: string, entry: { platform: string; codeVerifier?: string; redirectUri: string }) {
  pendingStates.set(state, entry);
  persistStates();
}
export function consumeState(state: string | undefined) {
  const pending = state ? pendingStates.get(state) : undefined;
  if (pending) {
    pendingStates.delete(state!);
    persistStates();
  }
  return pending;
}
try {
  for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')))) pendingStates.set(k, v as any);
} catch {}

export function maskToken(token: string): string {
  if (token.length <= 12) return `${token.slice(0, 3)}...`;
  return `${token.slice(0, 8)}...${token.slice(-4)}`;
}
