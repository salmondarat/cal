import os from 'node:os';
import path from 'node:path';
import 'dotenv/config';

export const PORT = Number(process.env.OAUTH_SERVER_PORT || 8787);
export const APP_BASE = process.env.APP_URL || 'http://localhost:3000';
export const GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v26.0';

export const META_APP_ID = process.env.META_APP_ID || '';
export const META_APP_SECRET = process.env.META_APP_SECRET || '';
export const TIKTOK_CLIENT_KEY = process.env.TIKTOK_CLIENT_KEY || '';
export const TIKTOK_CLIENT_SECRET = process.env.TIKTOK_CLIENT_SECRET || '';
export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
export const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
// Threads usually needs its OWN Meta app (use cases can't be combined in the new dashboard).
// Falls back to the main Meta app when THREADS_APP_ID/SECRET are not set.
export const THREADS_APP_ID = process.env.THREADS_APP_ID || META_APP_ID;
export const THREADS_APP_SECRET = process.env.THREADS_APP_SECRET || META_APP_SECRET;
// Instagram API with Instagram Login (works without access to a personal FB account).
export const IG_APP_ID = process.env.IG_APP_ID || THREADS_APP_ID;
export const IG_APP_SECRET = process.env.IG_APP_SECRET || THREADS_APP_SECRET;

export const STORE_DIR = path.resolve('.secrets');
export const STORE_FILE = path.join(STORE_DIR, 'connections.json');

// Per-OS data location. The old expression fell back to AppData/Local on every
// platform, which planted a Windows-style tree under $HOME on Linux.
export function defaultDataDir(): string {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'RelateSocial');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'RelateSocial');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'RelateSocial');
}

export const DATA_DIR = process.env.RELATE_DATA_DIR ? path.resolve(process.env.RELATE_DATA_DIR) : defaultDataDir();
export const MEDIA_DIR = path.join(DATA_DIR, 'media');
export const DATE_FOLDER_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_MEDIA_BYTES = 1024 * 1024 * 1024; // 1GB, matches the app's per-file cap

export const MEDIA_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};
