import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { STORE_DIR } from './config.ts';

// ---------- Access gate (LAN password) ----------

const SESSION_KEY_FILE = path.join(STORE_DIR, 'session.key');
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
let sessionKey: Buffer | null = null;

export function getSessionKey(): Buffer {
  if (sessionKey) return sessionKey;
  try {
    const existing = Buffer.from(fs.readFileSync(SESSION_KEY_FILE, 'utf8').trim(), 'hex');
    if (existing.length === 32) {
      sessionKey = existing;
      return sessionKey;
    }
  } catch {}
  sessionKey = crypto.randomBytes(32);
  fs.mkdirSync(STORE_DIR, { recursive: true });
  fs.writeFileSync(SESSION_KEY_FILE, sessionKey.toString('hex'), { mode: 0o600 });
  return sessionKey;
}

// Read at call time so tests (and password changes) take effect immediately.
export function gateEnabled(): boolean {
  return Boolean(String(process.env.APP_PASSWORD || '').trim());
}

// Bound to the password itself: changing APP_PASSWORD invalidates every
// issued session.
export function expectedSessionToken(): string {
  const digest = crypto.createHash('sha256').update(String(process.env.APP_PASSWORD || '')).digest('hex');
  return crypto.createHmac('sha256', getSessionKey()).update(`relate-session:${digest}`).digest('base64url');
}

export function hasValidSession(req: express.Request): boolean {
  let got = '';
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === 'relate_session') got = decodeURIComponent(rest.join('='));
  }
  const expected = expectedSessionToken();
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function gateLoginHtml(message?: string): string {
  const safe = String(message || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html><html><body style="font-family:sans-serif;max-width:340px;margin:60px auto;text-align:center">
<h2>Relate Social</h2><p>This server is password protected.</p>
${safe ? `<p style="color:#b00">${safe}</p>` : ''}
<form id="f"><input id="p" type="password" placeholder="Password" autofocus style="padding:8px;width:70%">
<button type="submit" style="padding:8px">Unlock</button></form>
<script>
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await fetch('/gate/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: document.getElementById('p').value }) });
  if (res.ok) location.reload(); else location.href = '/gate/login?error=wrong';
});
</script></body></html>`;
}

export function accessGate(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!gateEnabled()) return next();
  const p = req.path;
  // The login endpoints and the signed public-media downloads (fetched by
  // Meta/TikTok servers, which hold no session) stay open.
  if (p === '/gate/login' || p.startsWith('/gate/') || p === '/api/gate/status' || p.startsWith('/api/public-media/')) return next();
  if (hasValidSession(req)) return next();
  if (req.method === 'GET' && /text\/html/.test(String(req.headers.accept || ''))) {
    return res.status(401).type('html').send(gateLoginHtml(req.query.error === 'wrong' ? 'That password is not correct.' : undefined));
  }
  return res.status(401).json({ error: 'This Relate Social server is password protected.' });
}

export function installGate(app: express.Express) {
  app.use(accessGate);

  app.post('/gate/login', (req, res) => {
    if (!gateEnabled()) return res.json({ ok: true });
    const given = Buffer.from(String(req.body?.password ?? ''));
    const expectedBuf = Buffer.from(String(process.env.APP_PASSWORD || ''));
    const ok = given.length === expectedBuf.length && crypto.timingSafeEqual(given, expectedBuf);
    if (!ok) return res.status(401).json({ error: 'That password is not correct.' });
    res.setHeader('Set-Cookie', `relate_session=${expectedSessionToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
    res.json({ ok: true });
  });

  app.get('/gate/login', (_req, res) => {
    res.type('html').send(gateLoginHtml(_req.query.error === 'wrong' ? 'That password is not correct.' : undefined));
  });

  app.get('/api/gate/status', (req, res) => {
    res.json({ required: gateEnabled(), authenticated: !gateEnabled() || hasValidSession(req) });
  });
}

