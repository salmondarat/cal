import crypto from 'node:crypto';
import express from 'express';
import {
  APP_BASE,
  GRAPH_VERSION,
  META_APP_ID,
  META_APP_SECRET,
  TIKTOK_CLIENT_KEY,
  TIKTOK_CLIENT_SECRET,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  THREADS_APP_ID,
  THREADS_APP_SECRET,
  IG_APP_ID,
  IG_APP_SECRET,
} from './config.ts';
import { loadStore, saveStore, rememberState, consumeState, maskToken } from './store.ts';
import type { StoredConnection } from './store.ts';
import { logDetail } from './logger.ts';

// ---------- Sign-in flows (OAuth) ----------

export const router = express.Router();

export function connectionFailure(platformName: string): string {
  return `${platformName} could not finish signing in. Please try again. If it keeps failing, disconnect the account and reconnect.`;
}

export function providerFailure(provider: string, detail: string | undefined): string {
  const text = (detail || '').toLowerCase();
  if (/access_denied|user (denied|cancel)|cancelled|canceled|press cancel/.test(text)) {
    return 'Sign-in was cancelled. No changes were made.';
  }
  if (/invalid|unauthorized|not found|disabled|misconfigur/.test(text)) {
    return `${provider} rejected this app's sign-in settings. Check the app configuration and try again.`;
  }
  if (/redirect|callback|uri/.test(text)) {
    return `${provider} could not return to this app. Check that the callback address in the app settings matches this app.`;
  }
  if (/permission|scope|consent/.test(text)) {
    return 'Some required permissions were not approved. Approve all requested access and try again.';
  }
  if (/expired|session|timeout/.test(text)) {
    return 'The sign-in session expired. Please start again.';
  }
  return connectionFailure(provider);
}

export function missingConfig(res: express.Response, keys: string[]) {
  const missing = keys.filter((k) => !process.env[k]);
  if (missing.length) {
    logDetail('missing configuration', missing.join(', '));
    res.status(400).json({
      error: 'This platform is not fully configured yet. Add its app credentials to the backend, then try again.',
    });
    return true;
  }
  return false;
}

export function callbackHtml(platformName: string, ok: boolean, detail: string): string {
  const plain = detail.replace(/<[^>]+>/g, '');
  const safe = plain.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<!doctype html><html><body style="font-family:sans-serif;text-align:center;padding:40px">
<h2>${ok ? `${platformName} connected` : `${platformName} connection failed`}</h2><p>${safe}</p>
<script>
if (window.opener) window.opener.postMessage({ type: 'relate-oauth', platform: '${platformName}', ok: ${ok}, message: ${JSON.stringify(plain)} }, '*');
setTimeout(() => window.close(), 1500);
</script></body></html>`;
}

export function toPublicConnection(conn: StoredConnection) {
  return {
    connected: true,
    maskedToken: maskToken(conn.accessToken),
    accountIds: conn.accountIds,
    accountNames: conn.accountNames,
    scopes: conn.scopes,
    connectedAt: conn.connectedAt,
    expiresAt: conn.expiresAt,
  };
}

export function publicConnections() {
  const store = loadStore();
  const out: Record<string, any> = {};
  for (const [platform, conn] of Object.entries(store)) {
    if (platform === 'instagramAccounts' || platform === 'activeInstagramId' || !conn) continue;
    out[platform] = toPublicConnection(conn as StoredConnection);
  }

  const igAccounts = store.instagramAccounts || {};
  const activeIgId = store.activeInstagramId;
  if (activeIgId && igAccounts[activeIgId]) {
    out.instagram = toPublicConnection(igAccounts[activeIgId]);
  }
  out.instagramAccounts = Object.entries(igAccounts).map(([id, conn]) => ({
    id,
    accountName: conn.accountNames[0],
    connectedAt: conn.connectedAt,
    expiresAt: conn.expiresAt,
    active: id === activeIgId,
  }));
  return out;
}

// ---------- Meta (Facebook + Instagram) ----------

const META_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
  'business_management',
  'read_insights',
];

router.get('/auth/meta/start', (_req, res) => {
  if (missingConfig(res, ['META_APP_ID', 'META_APP_SECRET'])) return;
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = `${APP_BASE}/auth/meta/callback`;
  rememberState(state, { platform: 'meta', redirectUri });
  const url =
    `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth` +
    `?client_id=${encodeURIComponent(META_APP_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent(META_SCOPES.join(','))}` +
    `&state=${state}`;
  res.redirect(url);
});

export async function graphGet(url: string, token: string): Promise<any> {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}access_token=${encodeURIComponent(token)}`);
  const json: any = await res.json();
  if (json.error) {
    logDetail('Meta request failed', json.error.message);
    throw new Error('Meta could not complete the request. Please try again.');
  }
  return json;
}

router.get('/auth/meta/callback', async (req, res) => {
  const { code, state, error_description } = req.query as Record<string, string>;
  if (error_description) {
    logDetail('Meta sign-in declined', error_description);
    return res.send(callbackHtml('Meta', false, providerFailure('Meta', error_description)));
  }
  const pending = consumeState(state);
  if (!code || !pending || pending.platform !== 'meta') {
    return res.send(callbackHtml('Meta', false, 'The sign-in link expired. Please start again.'));
  }
  try {
    const exchange = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: META_APP_ID,
        client_secret: META_APP_SECRET,
        redirect_uri: pending.redirectUri,
        code,
      }),
    });
    const shortLived: any = await exchange.json();
    if (shortLived.error) {
      logDetail('Meta token exchange failed', shortLived.error.message);
      throw new Error(connectionFailure('Meta'));
    }

    const longRes = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token?grant_type=fb_exchange_token` +
        `&client_id=${encodeURIComponent(META_APP_ID)}&client_secret=${encodeURIComponent(META_APP_SECRET)}` +
        `&fb_exchange_token=${encodeURIComponent(shortLived.access_token)}`,
    );
    const longLived: any = await longRes.json();
    if (longLived.error) {
      logDetail('Meta long-lived token exchange failed', longLived.error.message);
      throw new Error(connectionFailure('Meta'));
    }
    const userToken = longLived.access_token;

    const me = await graphGet(`https://graph.facebook.com/${GRAPH_VERSION}/me?fields=id,name`, userToken);
    const accounts = await graphGet(
      `https://graph.facebook.com/${GRAPH_VERSION}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}`,
      userToken,
    );
    const pages = (accounts.data || []).map((p: any) => ({
      id: p.id,
      name: p.name,
      accessToken: p.access_token,
      instagramId: p.instagram_business_account?.id,
      instagramUsername: p.instagram_business_account?.username,
    }));

    for (const page of pages) {
      if (page.instagramId) continue;
      try {
        const ig: any = await graphGet(
          `https://graph.facebook.com/${GRAPH_VERSION}/${page.id}/connected_instagram_account?fields=id,username`,
          page.accessToken,
        );
        if (ig.id) {
          page.instagramId = ig.id;
          page.instagramUsername = ig.username;
        }
      } catch {
        // page has no connected Instagram professional account
      }
    }

    // Keep only scopes actually granted — the dialog lets users uncheck some.
    let grantedScopes = META_SCOPES;
    try {
      const perms: any = await graphGet(`https://graph.facebook.com/${GRAPH_VERSION}/me/permissions`, userToken);
      const granted = (perms.data || [])
        .filter((p: any) => p.permission_status === 'granted')
        .map((p: any) => p.permission);
      if (granted.length) grantedScopes = granted;
    } catch {
      // permission list unreadable; keep requested scopes
    }

    const store = loadStore();
    store.meta = {
      accessToken: userToken,
      tokenType: 'meta_long_lived_user',
      expiresAt: Date.now() + (longLived.expires_in ? longLived.expires_in * 1000 : 59 * 86400 * 1000),
      accountIds: [me.id, ...pages.map((p: any) => p.id)],
      accountNames: [me.name, ...pages.map((p: any) => `${p.name}${p.instagramUsername ? ` (@${p.instagramUsername})` : ''}`)],
      scopes: grantedScopes,
      connectedAt: new Date().toISOString(),
      metaPages: pages,
    };
    saveStore(store);
    res.send(callbackHtml('Meta', true, `Connected as <b>${me.name}</b> with ${pages.length} page(s).`));
  } catch (err: any) {
    logDetail('Meta sign-in failed', err);
    res.send(callbackHtml('Meta', false, connectionFailure('Meta')));
  }
});

// ---------- TikTok ----------

const TIKTOK_SCOPES = ['user.info.basic', 'video.list', 'video.publish', 'video.upload'];

router.get('/auth/tiktok/start', (_req, res) => {
  if (missingConfig(res, ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'])) return;
  const state = crypto.randomBytes(16).toString('hex');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const redirectUri = `${APP_BASE}/auth/tiktok/callback`;
  rememberState(state, { platform: 'tiktok', codeVerifier: verifier, redirectUri });
  const url =
    'https://www.tiktok.com/v2/auth/authorize/' +
    `?client_key=${encodeURIComponent(TIKTOK_CLIENT_KEY)}` +
    `&response_type=code&scope=${encodeURIComponent(TIKTOK_SCOPES.join(','))}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}` +
    `&code_challenge=${challenge}&code_challenge_method=S256`;
  res.redirect(url);
});

router.get('/auth/tiktok/callback', async (req, res) => {
  const { code, state, error } = req.query as Record<string, string>;
  if (error) {
    logDetail('TikTok sign-in declined', error);
    return res.send(callbackHtml('TikTok', false, providerFailure('TikTok', error)));
  }
  const pending = consumeState(state);
  if (!code || !pending || pending.platform !== 'tiktok') {
    return res.send(callbackHtml('TikTok', false, 'The sign-in link expired. Please start again.'));
  }
  try {
    const tokenRes = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: TIKTOK_CLIENT_KEY,
        client_secret: TIKTOK_CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
        redirect_uri: pending.redirectUri,
        code_verifier: pending.codeVerifier || '',
      }),
    });
    const token: any = await tokenRes.json();
    if (token.error || !token.access_token) {
      logDetail('TikTok token exchange failed', token.error_description || token.error);
      throw new Error(connectionFailure('TikTok'));
    }

    const infoRes = await fetch(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,avatar_url,display_name',
      { headers: { Authorization: `Bearer ${token.access_token}` } },
    );
    const info: any = await infoRes.json();
    const user = info.data?.user;
    if (!user) {
      logDetail('TikTok profile request failed', info.error?.message);
      throw new Error(connectionFailure('TikTok'));
    }

    const store = loadStore();
    store.tiktok = {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      tokenType: 'tiktok_access_token',
      expiresAt: Date.now() + (token.expires_in ? token.expires_in * 1000 : 86400 * 1000),
      accountIds: [user.open_id],
      accountNames: [user.display_name],
      scopes: (token.scope ? String(token.scope).split(',') : TIKTOK_SCOPES),
      connectedAt: new Date().toISOString(),
    };
    saveStore(store);
    res.send(callbackHtml('TikTok', true, `Connected as <b>${user.display_name}</b>.`));
  } catch (err: any) {
    logDetail('TikTok sign-in failed', err);
    res.send(callbackHtml('TikTok', false, connectionFailure('TikTok')));
  }
});

// ---------- YouTube (Google OAuth 2.0) ----------

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.upload',
];

router.get('/auth/google/start', (_req, res) => {
  if (missingConfig(res, ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'])) return;
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = `${APP_BASE}/auth/google/callback`;
  rememberState(state, { platform: 'google', redirectUri });
  const url =
    'https://accounts.google.com/o/oauth2/v2/auth' +
    `?client_id=${encodeURIComponent(GOOGLE_CLIENT_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    '&response_type=code' +
    '&access_type=offline&prompt=consent' +
    `&scope=${encodeURIComponent(GOOGLE_SCOPES.join(' '))}` +
    `&state=${state}`;
  res.redirect(url);
});

router.get('/auth/google/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query as Record<string, string>;
  if (error) {
    logDetail('YouTube sign-in declined', error_description || error);
    return res.send(callbackHtml('YouTube', false, providerFailure('Google', error_description || error)));
  }
  const pending = consumeState(state);
  if (!code || !pending || pending.platform !== 'google') {
    return res.send(callbackHtml('YouTube', false, 'The sign-in link expired. Please start again.'));
  }
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
        redirect_uri: pending.redirectUri,
      }),
    });
    const token: any = await tokenRes.json();
    if (token.error) {
      logDetail('YouTube token exchange failed', `${token.error}: ${token.error_description || ''}`);
      throw new Error(connectionFailure('YouTube'));
    }

    const channelsRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&mine=true',
      { headers: { Authorization: `Bearer ${token.access_token}` } },
    );
    const channels: any = await channelsRes.json();
    if (channels.error) {
      logDetail('YouTube channel request failed', channels.error.message);
      throw new Error(connectionFailure('YouTube'));
    }
    const items = channels.items || [];
    if (!items.length) {
      return res.send(callbackHtml('YouTube', false, 'Account authorized, but it owns no YouTube channel. Create a channel first, then reconnect.'));
    }

    const store = loadStore();
    store.youtube = {
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      tokenType: 'google_oauth',
      expiresAt: Date.now() + (token.expires_in ? token.expires_in * 1000 : 3600 * 1000),
      accountIds: items.map((c: any) => c.id),
      accountNames: items.map((c: any) => c.snippet.title),
      scopes: (token.scope ? String(token.scope).split(' ') : GOOGLE_SCOPES),
      connectedAt: new Date().toISOString(),
    };
    saveStore(store);
    res.send(callbackHtml('YouTube', true, `Connected channel <b>${items[0].snippet.title}</b>.`));
  } catch (err: any) {
    logDetail('YouTube sign-in failed', err);
    res.send(callbackHtml('YouTube', false, connectionFailure('YouTube')));
  }
});

// ---------- Threads (same Meta app, Threads API product enabled) ----------

const THREADS_SCOPES = ['threads_basic', 'threads_content_publish', 'threads_delete', 'threads_manage_replies'];

function threadsRedirectUri(): string {
  // Threads requires HTTPS redirect URIs; redirectmeto proxies for local dev.
  return APP_BASE.startsWith('http://')
    ? `https://redirectmeto.com/${APP_BASE}/auth/threads/callback`
    : `${APP_BASE}/auth/threads/callback`;
}

router.get('/auth/threads/start', (_req, res) => {
  if (!THREADS_APP_ID || !THREADS_APP_SECRET) {
    logDetail('missing configuration', 'Threads app credentials');
    res.status(400).json({
      error: 'Threads is not fully configured yet. Add its app credentials to the backend, then try again.',
    });
    return;
  }
  const state = crypto.randomBytes(16).toString('hex');
  rememberState(state, { platform: 'threads', redirectUri: threadsRedirectUri() });
  const url =
    'https://www.threads.net/oauth/authorize' +
    `?client_id=${encodeURIComponent(THREADS_APP_ID)}` +
    `&redirect_uri=${encodeURIComponent(threadsRedirectUri())}` +
    `&scope=${encodeURIComponent(THREADS_SCOPES.join(','))}` +
    '&response_type=code' +
    `&state=${state}`;
  res.redirect(url);
});

router.get('/auth/threads/callback', async (req, res) => {
  const { code, state, error_description } = req.query as Record<string, string>;
  if (error_description) {
    logDetail('Threads sign-in declined', error_description);
    return res.send(callbackHtml('Threads', false, providerFailure('Threads', error_description)));
  }
  const pending = consumeState(state);
  if (!code || !pending || pending.platform !== 'threads') {
    return res.send(callbackHtml('Threads', false, 'The sign-in link expired. Please start again.'));
  }
  try {
    const exchange = await fetch('https://graph.threads.net/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: THREADS_APP_ID,
        client_secret: THREADS_APP_SECRET,
        grant_type: 'authorization_code',
        redirect_uri: pending.redirectUri,
        code,
      }),
    });
    const short: any = await exchange.json();
    if (short.error) {
      logDetail('Threads token exchange failed', short.error.message);
      throw new Error(connectionFailure('Threads'));
    }

    const longRes = await fetch(
      'https://graph.threads.net/access_token?grant_type=th_exchange_token' +
        `&client_secret=${encodeURIComponent(THREADS_APP_SECRET)}` +
        `&access_token=${encodeURIComponent(short.access_token)}`,
    );
    const long: any = await longRes.json();
    if (long.error) {
      logDetail('Threads long-lived token exchange failed', long.error.message);
      throw new Error(connectionFailure('Threads'));
    }

    const infoRes = await fetch(
      'https://graph.threads.net/v1.0/me?fields=id,username,threads_profile_picture_url',
      { headers: { Authorization: `Bearer ${long.access_token}` } },
    );
    const info: any = await infoRes.json();
    if (info.error) {
      logDetail('Threads profile request failed', info.error.message);
      throw new Error(connectionFailure('Threads'));
    }

    const store = loadStore();
    store.threads = {
      accessToken: long.access_token,
      tokenType: 'threads_long_lived_user',
      expiresAt: Date.now() + (long.expires_in ? long.expires_in * 1000 : 58 * 86400 * 1000),
      accountIds: [info.id],
      accountNames: [`@${info.username}`],
      scopes: THREADS_SCOPES,
      connectedAt: new Date().toISOString(),
    };
    saveStore(store);
    res.send(callbackHtml('Threads', true, `Connected as <b>@${info.username}</b>.`));
  } catch (err: any) {
    logDetail('Threads sign-in failed', err);
    res.send(callbackHtml('Threads', false, connectionFailure('Threads')));
  }
});

// ---------- Instagram (API with Instagram Login — no personal FB account needed) ----------

const IG_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish'];

router.get('/auth/instagram/start', (_req, res) => {
  if (!IG_APP_ID || !IG_APP_SECRET) {
    logDetail('missing configuration', 'Instagram app credentials');
    res.status(400).json({
      error: 'Instagram is not fully configured yet. Add its app credentials to the backend, then try again.',
    });
    return;
  }
  const state = crypto.randomBytes(16).toString('hex');
  const redirectUri = `${APP_BASE}/auth/instagram/callback`;
  rememberState(state, { platform: 'instagram', redirectUri });
  const url =
    'https://www.instagram.com/oauth/authorize' +
    `?client_id=${encodeURIComponent(IG_APP_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    '&response_type=code' +
    `&scope=${encodeURIComponent(IG_SCOPES.join(','))}` +
    '&force_reauth=true' +
    `&state=${state}`;
  res.redirect(url);
});

router.get('/auth/instagram/callback', async (req, res) => {
  const { code, state, error_message, error_type } = req.query as Record<string, string>;
  if (error_message || error_type) {
    logDetail('Instagram sign-in declined', error_message || error_type);
    return res.send(callbackHtml('Instagram', false, providerFailure('Instagram', error_message || error_type)));
  }
  const pending = consumeState(state);
  if (!code || !pending || pending.platform !== 'instagram') {
    return res.send(callbackHtml('Instagram', false, 'The sign-in link expired. Please start again.'));
  }
  try {
    const exchange = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: IG_APP_ID,
        client_secret: IG_APP_SECRET,
        grant_type: 'authorization_code',
        redirect_uri: pending.redirectUri,
        code,
      }),
    });
    const short: any = await exchange.json();
    if (short.error_message) {
      logDetail('Instagram token exchange failed', `${short.error_type || 'instagram'}: ${short.error_message}`);
      throw new Error(connectionFailure('Instagram'));
    }

    const longRes = await fetch(
      `https://graph.instagram.com/${GRAPH_VERSION}/access_token?grant_type=ig_exchange_token` +
        `&client_secret=${encodeURIComponent(IG_APP_SECRET)}` +
        `&access_token=${encodeURIComponent(short.access_token)}`,
    );
    const long: any = await longRes.json();
    if (long.error_message) {
      logDetail('Instagram long-lived token exchange failed', long.error_message);
      throw new Error(connectionFailure('Instagram'));
    }

    const meRes = await fetch(
      `https://graph.instagram.com/${GRAPH_VERSION}/me?fields=user_id,username`,
      { headers: { Authorization: `Bearer ${long.access_token}` } },
    );
    const me: any = await meRes.json();
    if (me.error) {
      logDetail('Instagram profile request failed', me.error.message);
      throw new Error(connectionFailure('Instagram'));
    }

    const store = loadStore();
    const igAccount: StoredConnection = {
      accessToken: long.access_token,
      tokenType: 'ig_long_lived_user',
      expiresAt: Date.now() + (long.expires_in ? long.expires_in * 1000 : 58 * 86400 * 1000),
      accountIds: [me.user_id || me.id],
      accountNames: [`@${me.username}`],
      scopes: IG_SCOPES,
      connectedAt: new Date().toISOString(),
    };
    const igId = igAccount.accountIds[0];
    store.instagramAccounts = { ...(store.instagramAccounts || {}), [igId]: igAccount };
    store.activeInstagramId = igId;
    store.instagram = igAccount;
    saveStore(store);
    res.send(callbackHtml('Instagram', true, `Connected as <b>@${me.username}</b>.`));
  } catch (err: any) {
    logDetail('Instagram sign-in failed', err);
    res.send(callbackHtml('Instagram', false, connectionFailure('Instagram')));
  }
});

// ---------- Token refresh ----------

export function needsRefresh(conn: StoredConnection): boolean {
  return Boolean(conn.expiresAt && conn.expiresAt - Date.now() < 5 * 60 * 1000);
}

export async function freshAccessToken(storeKey: 'tiktok' | 'youtube' | 'threads' | 'instagram'): Promise<string> {
  const store = loadStore();
  const conn = store[storeKey];
  if (!conn) throw new Error('This account is not connected yet. Connect it first.');
  if (!needsRefresh(conn)) return conn.accessToken;

  let next: any;
  if (storeKey === 'tiktok') {
    if (!conn.refreshToken) throw new Error('Your TikTok session has expired. Reconnect TikTok to continue.');
    const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: TIKTOK_CLIENT_KEY,
        client_secret: TIKTOK_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: conn.refreshToken,
      }),
    });
    next = await res.json();
    if (next.error || !next.access_token) {
      logDetail('TikTok token refresh failed', next.error_description || next.error);
      throw new Error('We could not renew your TikTok session. Reconnect TikTok to continue.');
    }
  } else if (storeKey === 'youtube') {
    if (!conn.refreshToken) throw new Error('Your Google session has expired. Reconnect YouTube to continue.');
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: conn.refreshToken,
      }),
    });
    next = await res.json();
    if (next.error || !next.access_token) {
      logDetail('Google token refresh failed', `${next.error}: ${next.error_description || ''}`);
      throw new Error('We could not renew your Google session. Reconnect YouTube to continue.');
    }
  } else if (storeKey === 'instagram') {
    const res = await fetch(
      `https://graph.instagram.com/access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(conn.accessToken)}`,
    );
    next = await res.json();
    if (next.error_message || next.error) {
      logDetail('Instagram token refresh failed', next.error_message || next.error?.message);
      throw new Error('We could not renew your Instagram session. Reconnect Instagram to continue.');
    }
  } else {
    const res = await fetch(
      `https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(conn.accessToken)}`,
    );
    next = await res.json();
    if (next.error) {
      logDetail('Threads token refresh failed', next.error.message);
      throw new Error('We could not renew your Threads session. Reconnect Threads to continue.');
    }
  }

  conn.accessToken = next.access_token;
  if (next.refresh_token) conn.refreshToken = next.refresh_token;
  conn.expiresAt = Date.now() + (next.expires_in ? next.expires_in * 1000 : 3600 * 1000);
  const s2 = loadStore();
  s2[storeKey] = conn;
  if (storeKey === 'instagram') {
    s2.instagramAccounts = { ...(s2.instagramAccounts || {}), [conn.accountIds[0]]: conn };
  }
  saveStore(s2);
  return conn.accessToken;
}

