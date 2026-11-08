import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { DATA_DIR, MEDIA_DIR, MEDIA_MIME, MAX_MEDIA_BYTES } from './config.ts';
import { logDetail } from './logger.ts';
import {
  safeFileName, safeFolder, resolveInMediaDir, streamFileWithRange,
  THUMB_WIDTH, isThumbnailableImage, serveThumbnail,
  serveVideoThumbnail, servePlayable, sendPlayableStatus,
} from './media.ts';
import { isLocalRequest } from './request.ts';
import { expandUserPath, isPathInside } from './paths.ts';

export const router = express.Router();

// ---------- Local folder library (scan user-added folders) ----------

export const LIBRARY_ROOTS_FILE = path.join(DATA_DIR, 'library-roots.json');
export const LIBRARY_MEDIA_EXT = new Set([...Object.keys(MEDIA_MIME), '.avif', '.m4v']);
export const LIBRARY_MIME: Record<string, string> = {
  ...MEDIA_MIME,
  '.avif': 'image/avif',
  '.m4v': 'video/x-m4v',
};
export const LIBRARY_LIST_LIMIT = 2000;

export interface LibraryRoot {
  id: string;
  name: string;
  path: string;
  addedAt: string;
}

export function loadLibraryRoots(): LibraryRoot[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(LIBRARY_ROOTS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((r: any) => typeof r?.path === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLibraryRoots(roots: LibraryRoot[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LIBRARY_ROOTS_FILE, JSON.stringify(roots, null, 2));
}

export function rootById(id: unknown): LibraryRoot | undefined {
  return typeof id === 'string' ? loadLibraryRoots().find((r) => r.id === id) : undefined;
}

export function resolveInRoot(root: LibraryRoot, rel: unknown): string | null {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  const base = path.resolve(root.path);
  const abs = path.resolve(base, rel.replace(/^[/\\]+/, ''));
  const norm = process.platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s;
  const a = norm(abs);
  const b = norm(base);
  return a === b || a.startsWith(b + path.sep) ? abs : null;
}

export function libraryMime(name: string): string | null {
  const ext = path.extname(name).toLowerCase();
  return LIBRARY_MEDIA_EXT.has(ext) ? LIBRARY_MIME[ext] || 'application/octet-stream' : null;
}


export function isImportPath(candidate: string): boolean {
  let target: string;
  let base: string;
  try {
    target = fs.realpathSync(candidate);
    base = fs.realpathSync(IMPORTS_DIR);
  } catch {
    return false;
  }
  const norm = process.platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s;
  const a = norm(target);
  const b = norm(base);
  return a === b || a.startsWith(b + path.sep);
}

// Remote clients see the shared parts of the library: the universal store and
// imported collections. Folders indexed from the server machine's own disk
// stay loopback-only — a phone browsing them would browse someone else's
// computer, which is exactly what this UI is not for.
router.get('/api/library/roots', (req, res) => {
  const roots = loadLibraryRoots().map((r) => ({ ...r, exists: fs.existsSync(r.path), imported: isImportPath(r.path) }));
  if (isLocalRequest(req)) return res.json(roots);
  res.json(roots.filter((r) => r.imported));
});

export function libraryReadGuard(req: express.Request, rootPath: string): string | null {
  if (isLocalRequest(req)) return null;
  if (isImportPath(rootPath)) return null;
  return 'This folder lives on the computer running Relate Social and is only available there. Import a folder to share it across devices.';
}

router.post('/api/library/roots', (req, res) => {
  const raw = typeof req.body?.path === 'string' ? req.body.path : '';
  if (!raw.trim()) return res.status(400).json({ error: 'Enter a folder path first.' });
  const abs = expandUserPath(raw);
  if (!isLocalRequest(req)) {
    // Remote devices may only register imported collections; the server
    // machine's own folders are added from the server, never over the wire.
    if (!isPathInside(abs, [{ name: 'imports', path: IMPORTS_DIR, kind: 'custom' }])) {
      return res.status(403).json({ error: 'Folders from other devices are added by importing them, not by path.' });
    }
  }
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return res.status(404).json({ error: 'That folder could not be found. Check the path and try again.' });
  }
  if (!st.isDirectory()) return res.status(400).json({ error: 'That path points to a file, not a folder.' });
  if (!isLocalRequest(req) && !isImportPath(abs)) {
    return res.status(403).json({ error: 'Folders from other devices are added by importing them, not by path.' });
  }

  const roots = loadLibraryRoots();
  const norm = process.platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s;
  const existing = roots.find((r) => norm(path.resolve(r.path)) === norm(abs));
  if (existing) return res.json({ ...existing, exists: true });

  const id = crypto.createHash('sha1').update(norm(abs)).digest('hex').slice(0, 10);
  const root: LibraryRoot = {
    id,
    name: path.basename(abs) || abs,
    path: abs,
    addedAt: new Date().toISOString(),
  };
  roots.push(root);
  saveLibraryRoots(roots);
  res.status(201).json({ ...root, exists: true });
});

router.delete('/api/library/roots/:id', (req, res) => {
  const roots = loadLibraryRoots();
  const target = roots.find((r) => r.id === req.params.id);
  if (target && !isLocalRequest(req) && !isImportPath(target.path)) {
    return res.status(403).json({ error: 'This folder lives on the computer running Relate Social and is only available there. Import a folder to share it across devices.' });
  }
  const next = roots.filter((r) => r.id !== req.params.id);
  if (next.length === roots.length) return res.status(404).json({ error: 'That library folder is no longer available.' });
  saveLibraryRoots(next);
  res.json({ removed: req.params.id });
});

// ---------- Import from the accessing device ----------
// Files picked in a client's browser folder picker are uploaded here and live
// as collections under <DATA_DIR>/imports/<name>/, auto-registered as library
// roots so every existing list/thumbnail/stream route works on them.

export const IMPORTS_DIR = path.join(DATA_DIR, 'imports');

export function safeCollectionName(name: unknown): string | null {
  if (typeof name !== 'string' || !name.trim()) return null;
  const cleaned = safeFileName(name.trim().replace(/[/\\]/g, '_'));
  return cleaned && !cleaned.startsWith('.') ? cleaned : null;
}

export function resolveInImport(collection: string, rel: unknown): string | null {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  const base = path.resolve(IMPORTS_DIR, collection);
  const segments = rel.replace(/^[/\\]+/, '').split(/[\/\\]+/).filter((s) => s && s !== '.');
  if (segments.some((s) => s === '..' || s.startsWith('.'))) return null;
  const abs = path.resolve(base, ...segments);
  const norm = process.platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s;
  return norm(abs).startsWith(norm(base) + path.sep) ? abs : null;
}

export function ensureImportRoot(collection: string): LibraryRoot {
  const importPath = path.join(IMPORTS_DIR, collection);
  const roots = loadLibraryRoots();
  const norm = process.platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s;
  const existing = roots.find((r) => norm(path.resolve(r.path)) === norm(importPath));
  if (existing) return existing;
  const id = crypto.createHash('sha1').update(`import:${norm(importPath)}`).digest('hex').slice(0, 10);
  const root: LibraryRoot = { id, name: collection, path: importPath, addedAt: new Date().toISOString() };
  saveLibraryRoots([...roots, root]);
  return root;
}

router.post(
  '/api/imports',
  express.raw({ type: () => true, limit: `${MAX_MEDIA_BYTES}b` }),
  (req, res) => {
    const collection = safeCollectionName(req.query.collection);
    if (!collection) return res.status(400).json({ error: 'That import folder name is not valid.' });
    const abs = resolveInImport(collection, req.query.path);
    if (!abs) return res.status(400).json({ error: 'That file path is not valid.' });
    const ext = path.extname(abs).toLowerCase();
    if (!LIBRARY_MEDIA_EXT.has(ext)) return res.status(400).json({ error: 'That file type is not supported. Choose an image or video.' });
    const buf = req.body as Buffer;
    if (!buf?.length) return res.status(400).json({ error: 'No file was included in the upload.' });
    if (buf.length > MAX_MEDIA_BYTES) return res.status(413).json({ error: 'That file is too large. Choose one under 1 GB.' });

    fs.mkdirSync(path.dirname(abs), { recursive: true });
    let finalAbs = abs;
    for (let i = 1; fs.existsSync(finalAbs); i++) {
      finalAbs = path.join(path.dirname(abs), `${path.parse(abs).name}-${i}${ext}`);
    }
    fs.writeFileSync(finalAbs, buf);
    const root = ensureImportRoot(collection);
    res.status(201).json({
      collection,
      root: root.id,
      path: path.relative(path.resolve(IMPORTS_DIR, collection), finalAbs).split(path.sep).join('/'),
      size: buf.length,
      type: LIBRARY_MIME[ext] || 'application/octet-stream',
    });
  },
);

router.get('/api/imports', (_req, res) => {
  let names: string[] = [];
  try {
    names = fs.readdirSync(IMPORTS_DIR);
  } catch {
    return res.json([]);
  }
  const collections = names
    .filter((n) => !n.startsWith('.'))
    .map((name) => {
      const dir = path.join(IMPORTS_DIR, name);
      let files = 0;
      let bytes = 0;
      const walk = (d: string) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
          const child = path.join(d, entry.name);
          if (entry.isDirectory()) walk(child);
          else if (entry.isFile() && LIBRARY_MEDIA_EXT.has(path.extname(child).toLowerCase())) {
            files++;
            bytes += fs.statSync(child).size;
          }
        }
      };
      try {
        if (fs.statSync(dir).isDirectory()) walk(dir);
      } catch {
        return null;
      }
      return { name, files, bytes };
    })
    .filter(Boolean);
  res.json(collections);
});

// Every media file inside imported collections, flattened and shaped like
// /api/storage/media entries, so the Stored tab can show server-held media
// (uploads + imports) in one list.
router.get('/api/imports/files', (_req, res) => {
  const out: any[] = [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(IMPORTS_DIR);
  } catch {
    return res.json(out);
  }
  for (const collection of names) {
    if (collection.startsWith('.')) continue;
    const root = ensureImportRoot(collection);
    const base = path.join(IMPORTS_DIR, collection);
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const child = path.join(dir, entry.name);
        if (entry.isDirectory()) { walk(child); continue; }
        const ext = path.extname(child).toLowerCase();
        if (!entry.isFile() || !LIBRARY_MEDIA_EXT.has(ext)) continue;
        const st = fs.statSync(child);
        const rel = path.relative(base, child).split(path.sep).join('/');
        const encoded = encodeURIComponent(rel);
        const fileUrl = `/api/library/file?root=${root.id}&path=${encoded}`;
        const mime = LIBRARY_MIME[ext] || 'application/octet-stream';
        const version = Math.round(st.mtimeMs);
        out.push({
          collection,
          path: rel,
          name: entry.name,
          size: st.size,
          type: mime,
          modifiedAt: st.mtime.toISOString(),
          url: fileUrl,
          playUrl: mime.startsWith('video/') ? `/api/library/stream?root=${root.id}&path=${encoded}` : undefined,
          thumbUrl: mime.startsWith('video/')
            ? `/api/library/video-thumbnail?root=${root.id}&path=${encoded}&w=${THUMB_WIDTH}&v=${version}`
            : isThumbnailableImage(entry.name)
              ? `/api/library/thumbnail?root=${root.id}&path=${encoded}&w=${THUMB_WIDTH}&v=${version}`
              : undefined,
        });
      }
    };
    try {
      if (fs.statSync(base).isDirectory()) walk(base);
    } catch { /* collection vanished mid-request */ }
  }
  res.json(out);
});

router.delete('/api/imports', (req, res) => {
  const collection = safeCollectionName(req.query.collection);
  if (!collection) return res.status(400).json({ error: 'That import folder name is not valid.' });
  const abs = resolveInImport(collection, req.query.path);
  if (!abs) return res.status(400).json({ error: 'That file path is not valid.' });
  try {
    fs.unlinkSync(abs);
  } catch {
    return res.status(404).json({ error: 'That file could not be found.' });
  }
  res.json({ deleted: `${collection}/${String(req.query.path)}` });
});

router.get('/api/library/list', (req, res) => {
  const root = rootById(req.query.root);
  if (!root) return res.status(404).json({ error: 'That library folder is not available.' });
  const blocked = libraryReadGuard(req, root.path);
  if (blocked) return res.status(403).json({ error: blocked });
  const rel = typeof req.query.path === 'string' ? req.query.path : '';
  const abs = resolveInRoot(root, rel);
  if (!abs) return res.status(400).json({ error: 'That folder path is not valid.' });

  let names: string[];
  try {
    names = fs.readdirSync(abs);
  } catch {
    return res.status(404).json({ error: 'That folder could not be found. Check the path and try again.' });
  }

  const folders: { name: string; path: string }[] = [];
  const files: any[] = [];
  let truncated = false;
  for (const name of names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    if (name.startsWith('.')) continue;
    const childRel = rel ? `${rel}/${name}` : name;
    const childAbs = path.join(abs, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(childAbs);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      folders.push({ name, path: childRel });
      continue;
    }
    if (!st.isFile() || !libraryMime(name)) continue;
    if (files.length >= LIBRARY_LIST_LIMIT) {
      truncated = true;
      continue;
    }
    const fileMime = libraryMime(name)!;
    const fileUrl = `/api/library/file?root=${root.id}&path=${encodeURIComponent(childRel)}`;
    const version = Math.round(st.mtimeMs);
    files.push({
      name,
      path: childRel,
      size: st.size,
      type: fileMime,
      modifiedAt: st.mtime.toISOString(),
      url: fileUrl,
      playUrl: fileMime.startsWith('video/')
        ? `/api/library/stream?root=${root.id}&path=${encodeURIComponent(childRel)}`
        : undefined,
      thumbUrl: fileMime.startsWith('video/')
        ? `/api/library/video-thumbnail?root=${root.id}&path=${encodeURIComponent(childRel)}&w=${THUMB_WIDTH}&v=${version}`
        : isThumbnailableImage(name)
          ? `/api/library/thumbnail?root=${root.id}&path=${encodeURIComponent(childRel)}&w=${THUMB_WIDTH}&v=${version}`
          : undefined,
    });
  }

  res.json({ root: { id: root.id, name: root.name, path: root.path }, path: rel, folders, files, truncated });
});

router.get('/api/library/thumbnail', (req, res) => {
  const root = rootById(req.query.root);
  if (!root) return res.status(404).json({ error: 'That library folder is not available.' });
  const blocked = libraryReadGuard(req, root.path);
  if (blocked) return res.status(403).json({ error: blocked });
  const abs = resolveInRoot(root, req.query.path);
  if (!abs) return res.status(400).json({ error: 'That folder path is not valid.' });
  void serveThumbnail(req, res, abs);
});


router.get('/api/library/file', (req, res) => {
  const root = rootById(req.query.root);
  if (!root) return res.status(404).json({ error: 'That library folder is not available.' });
  const blocked = libraryReadGuard(req, root.path);
  if (blocked) return res.status(403).json({ error: blocked });
  const abs = resolveInRoot(root, req.query.path);
  if (!abs) return res.status(400).json({ error: 'That folder path is not valid.' });

  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return res.status(404).json({ error: 'That file could not be found.' });
  }
  const mime = st.isFile() ? libraryMime(abs) : null;
  if (!mime) return res.status(404).json({ error: 'That file is not a supported image or video.' });

  streamFileWithRange(req, res, abs, mime, st);
});

router.get('/api/library/video-thumbnail', (req, res) => {
  const root = rootById(req.query.root);
  if (!root) return res.status(404).json({ error: 'That library folder is not available.' });
  const blocked = libraryReadGuard(req, root.path);
  if (blocked) return res.status(403).json({ error: blocked });
  const abs = resolveInRoot(root, req.query.path);
  if (!abs) return res.status(400).json({ error: 'That folder path is not valid.' });
  void serveVideoThumbnail(req, res, abs);
});

router.get('/api/library/stream', (req, res) => {
  const root = rootById(req.query.root);
  if (!root) return res.status(404).json({ error: 'That library folder is not available.' });
  const blocked = libraryReadGuard(req, root.path);
  if (blocked) return res.status(403).json({ error: blocked });
  const abs = resolveInRoot(root, req.query.path);
  if (!abs) return res.status(400).json({ error: 'That folder path is not valid.' });
  const mime = libraryMime(abs);
  if (!mime || !mime.startsWith('video/')) return res.status(404).json({ error: 'That file is not a supported video.' });
  void servePlayable(req, res, abs, mime);
});

router.get('/api/library/stream/status', (req, res) => {
  const root = rootById(req.query.root);
  if (!root) return res.status(404).json({ error: 'That library folder is not available.' });
  const blocked = libraryReadGuard(req, root.path);
  if (blocked) return res.status(403).json({ error: blocked });
  const abs = resolveInRoot(root, req.query.path);
  if (!abs) return res.status(400).json({ error: 'That folder path is not valid.' });
  void sendPlayableStatus(req, res, abs);
});
