import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { APP_BASE, STORE_DIR, DATA_DIR, MEDIA_DIR, MEDIA_MIME } from './config.ts';
import { logDetail, logPublish } from './logger.ts';
import { safeFileName, safeFolder, resolveInMediaDir, streamFileWithRange } from './media.ts';
import { rootById, resolveInRoot, libraryMime } from './library.ts';
import type { PlatformKey, MediaRef, ServerPost } from './posts.ts';

const MEDIA_SIGNING_FILE = path.join(STORE_DIR, 'media-signing.key');
const PUBLIC_MEDIA_TTL_MS = 6 * 60 * 60 * 1000;

export const router = express.Router();



// ---------- Publishing: public media URLs ----------

export function publicBaseUrl(): string | null {
  const raw = process.env.PUBLIC_MEDIA_BASE_URL || '';
  const candidate = raw || APP_BASE;
  if (!/^https?:\/\//i.test(candidate)) return null;
  if (/localhost|127\.0\.0\.1|\[::1\]/i.test(candidate)) return null;
  return candidate.replace(/\/+$/, '');
}

let signingKey: Buffer | null = null;
export function getSigningKey(): Buffer {
  if (signingKey) return signingKey;
  try {
    const existing = Buffer.from(fs.readFileSync(MEDIA_SIGNING_FILE, 'utf8').trim(), 'hex');
    if (existing.length === 32) {
      signingKey = existing;
      return signingKey;
    }
  } catch {}
  signingKey = crypto.randomBytes(32);
  fs.mkdirSync(STORE_DIR, { recursive: true });
  fs.writeFileSync(MEDIA_SIGNING_FILE, signingKey.toString('hex'), { mode: 0o600 });
  return signingKey;
}

interface MediaTokenPayload {
  k: MediaRef['kind'];
  d?: string;
  n?: string;
  r?: string;
  e: number;
}

export function publicMediaToken(ref: MediaRef): string {
  const payload: MediaTokenPayload = { k: ref.kind, d: ref.date, n: ref.path, r: ref.rootId, e: Date.now() + PUBLIC_MEDIA_TTL_MS };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function readPublicMediaToken(token: string): { ok: true; ref: MediaRef } | { ok: false; error: string } {
  const dot = token.lastIndexOf('.');
  if (dot < 1) return { ok: false, error: 'That media link is not valid.' };
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', getSigningKey()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, error: 'That media link failed its signature check.' };
  let payload: MediaTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'That media link is not valid.' };
  }
  if (!payload.e || payload.e < Date.now()) return { ok: false, error: 'That media link has expired.' };
  return { ok: true, ref: { kind: payload.k, name: payload.n || 'media', type: '', size: 0, date: payload.d, path: payload.n, rootId: payload.r } };
}

// Resolves what the browser stored into a file the backend can actually serve.
export function resolveMediaRef(item: any): MediaRef {
  const name = typeof item?.name === 'string' ? item.name : 'media';
  const type = typeof item?.type === 'string' ? item.type : '';
  const size = Number(item?.size) || 0;
  const url = typeof item?.url === 'string' ? item.url : '';

  const fromFields = (date: unknown, fileName: unknown) => {
    if (!safeFolder(date) || typeof fileName !== 'string') return null;
    const safe = safeFileName(fileName);
    if (!safe) return null;
    const abs = resolveInMediaDir(date as string, safe);
    return abs && fs.existsSync(abs) ? { date: date as string, path: safe, abs } : null;
  };

  const direct = fromFields(item?.folderDate, name);
  const fromUrl = /^\/api\/storage\/media\/file\?/.test(url) ? new URL(url, 'http://local') : null;
  const viaUrl = fromUrl?.searchParams ? fromFields(fromUrl.searchParams.get('date'), fromUrl.searchParams.get('name')) : null;
  const hit = direct || viaUrl;
  if (hit) {
    return {
      kind: 'media',
      name,
      type: type || MEDIA_MIME[path.extname(hit.abs).toLowerCase()] || 'application/octet-stream',
      size: size || fs.statSync(hit.abs).size,
      date: hit.date,
      path: hit.path,
    };
  }

  const libraryRel = typeof item?.libraryPath === 'string' ? item.libraryPath : null;
  let rootId = typeof item?.libraryRootId === 'string' ? item.libraryRootId : '';
  if (!rootId && typeof item?.id === 'string') rootId = /^library:([^/]+)\//.exec(item.id)?.[1] || '';
  const libUrl = /^\/api\/library\/file\?/.test(url) ? new URL(url, 'http://local') : null;
  if (!rootId && libUrl) rootId = libUrl.searchParams.get('root') || '';
  const relPath = libraryRel || (libUrl ? libUrl.searchParams.get('path') : null);
  if (rootId && relPath) {
    const root = rootById(rootId);
    if (root) {
      const abs = resolveInRoot(root, relPath);
      if (abs && fs.existsSync(abs)) {
        return {
          kind: 'library',
          name,
          type: type || libraryMime(path.basename(relPath)) || 'application/octet-stream',
          size: size || fs.statSync(abs).size,
          rootId: root.id,
          path: relPath,
        };
      }
    }
  }

  if (/^https:\/\//i.test(url)) return { kind: 'remote', name, type, size, url };
  return { kind: 'missing', name, type, size };
}

export function postMediaRefs(post: ServerPost): MediaRef[] {
  return (post.media || []).map(resolveMediaRef);
}

export function publicUrlForRef(ref: MediaRef): { url?: string; error?: string } {
  if (ref.kind === 'remote') return { url: ref.url };
  if (ref.kind === 'missing') return { error: `"${ref.name}" is not in shared media storage, so the platform cannot download it.` };
  if (ref.kind !== 'media' && ref.kind !== 'library') return { error: `"${ref.name}" cannot be served publicly.` };
  const base = publicBaseUrl();
  if (!base) {
    return {
      error:
        'No public web address is configured. Instagram and Threads download the file themselves, so set PUBLIC_MEDIA_BASE_URL (or a non-localhost APP_URL) to your tunnel or domain.',
    };
  }
  return { url: `${base}/api/public-media/${publicMediaToken(ref)}` };
}

export function absForRef(ref: MediaRef): string | null {
  if (ref.kind === 'media' && ref.date && ref.path) return resolveInMediaDir(ref.date, ref.path);
  if (ref.kind === 'library' && ref.rootId && ref.path) {
    const root = rootById(ref.rootId);
    return root ? resolveInRoot(root, ref.path) : null;
  }
  return null;
}

function servePublicMedia(req: express.Request, res: express.Response) {
  const parsed = readPublicMediaToken(String(req.params.token || ''));
  if (!parsed.ok) return res.status(403).json({ error: parsed.error });
  const ref = parsed.ref;
  const abs = absForRef(ref);
  if (!abs) return res.status(400).json({ error: 'That media link is not valid.' });
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return res.status(404).json({ error: 'That file could not be found.' });
  }
  if (!st.isFile()) return res.status(404).json({ error: 'That file could not be found.' });
  const mime =
    MEDIA_MIME[path.extname(abs).toLowerCase()] ||
    libraryMime(path.basename(abs)) ||
    'application/octet-stream';
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(path.basename(abs))}"`);
  res.setHeader('Cache-Control', 'public, max-age=300');
  streamFileWithRange(req, res, abs, mime, st);
}

router.get('/api/public-media/:token', servePublicMedia);
router.head('/api/public-media/:token', servePublicMedia);

// Meta fetches the media URL with curl; check that path before the API call so
// a dead tunnel reads as "not reachable" instead of an opaque publish failure.
export async function probePublicMediaUrl(url: string): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0', 'User-Agent': 'relate-social-preflight/1.0' }, redirect: 'follow' });
    if (res.status === 200 || res.status === 206) {
      await res.body?.cancel?.();
      return { ok: true, status: res.status };
    }
    await res.body?.cancel?.();
    return {
      ok: false,
      status: res.status,
      error:
        res.status === 530
          ? `your public address is not reachable right now (Cloudflare error ${res.status}: the tunnel is down — restart it and retry)`
          : `your public address returned HTTP ${res.status}`,
    };
  } catch (err: any) {
    return { ok: false, error: `your public address could not be reached (${err?.message || 'network error'})` };
  }
}

export async function readyPublicUrls(refs: MediaRef[]): Promise<string[]> {
  const base = publicBaseUrl();
  const urls: string[] = [];
  const problems: string[] = [];
  for (const ref of refs) {
    const { url, error } = publicUrlForRef(ref);
    if (!url) {
      problems.push(error || `"${ref.name}" has no public URL.`);
      continue;
    }
    if (base && url.startsWith(base)) {
      const probe = await probePublicMediaUrl(url);
      if (!probe.ok) {
        problems.push(`"${ref.name}" cannot be downloaded by the platform: ${probe.error}`);
        logPublish('media-probe-failed', { host: base, file: ref.name, status: probe.status, error: probe.error });
        continue;
      }
    }
    urls.push(url);
  }
  if (problems.length) throw new Error(problems.join(' '));
  return urls;
}

