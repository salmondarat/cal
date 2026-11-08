import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.ts';

// ---------- Publishing: platform keys ----------

export type PlatformKey = 'instagram' | 'facebook' | 'threads' | 'tiktok' | 'youtube';
export const PUBLISH_PLATFORMS: PlatformKey[] = ['instagram', 'facebook', 'threads', 'tiktok', 'youtube'];
export const PLATFORM_NAMES: Record<PlatformKey, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  threads: 'Threads',
  tiktok: 'TikTok',
  youtube: 'YouTube',
};
export const PLATFORM_CHAR_LIMITS: Record<PlatformKey, number> = {
  instagram: 2200,
  facebook: 63206,
  threads: 500,
  tiktok: 2200,
  youtube: 5000,
};

// ---------- Publishing: server-side post store ----------

export interface PlatformResult {
  status: 'success' | 'failed' | 'skipped';
  attemptedAt: string;
  platformPostId?: string;
  permalink?: string;
  profileUrl?: string;
  containerId?: string;
  error?: string;
  via?: string;
  durationMs?: number;
  deletedAt?: string;
}

export interface MediaRef {
  kind: 'media' | 'library' | 'remote' | 'missing';
  name: string;
  type: string;
  size: number;
  date?: string; // media-dir folder (kind=media)
  path?: string; // file name inside the folder, or library-relative path
  rootId?: string; // library root id
  url?: string; // already-public URL (kind=remote)
}

export interface ServerPost {
  id: string;
  title: string;
  campaignName?: string;
  scheduledDate: string;
  scheduledTime: string;
  platforms: PlatformKey[];
  format: string;
  media: any[];
  baseCaption: string;
  baseHashtags: string[];
  platformOverrides: Record<string, any>;
  platformAccounts?: Record<string, string>;
  status: 'draft' | 'scheduled' | 'publishing' | 'published' | 'partial' | 'failed';
  createdAt: string;
  updatedAt: string;
  publishAt: string;
  timezone: string;
  results?: Record<string, PlatformResult>;
  attempts: number;
  nextTryAt?: string;
  lastError?: string;
  startedAt?: string;
  publishedAt?: string;
  deletedAt?: string;
}

const POSTS_FILE = path.join(DATA_DIR, 'posts.json');
export const RETRY_BACKOFF_MS = [2 * 60_000, 10 * 60_000, 30 * 60_000];

export function loadPosts(): ServerPost[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((p: any) => p && typeof p.id === 'string') : [];
  } catch {
    return [];
  }
}

export function savePosts(posts: ServerPost[]) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${POSTS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(posts, null, 2));
  fs.renameSync(tmp, POSTS_FILE);
}

export function upsertStoredPost(next: ServerPost): ServerPost {
  const posts = loadPosts();
  const i = posts.findIndex((p) => p.id === next.id);
  if (i >= 0) posts[i] = next;
  else posts.unshift(next);
  savePosts(posts);
  return next;
}

export function getStoredPost(id: string): ServerPost | undefined {
  return loadPosts().find((p) => p.id === id);
}

export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// Scheduled times are wall-clock strings typed in the calendar; the backend's
// own clock is the authority for when a post is due.
export function computePublishAt(date: unknown, time: unknown): string | null {
  // Tolerate the two shapes agents and browsers actually send: a bare
  // YYYY-MM-DD or a full ISO timestamp (its date part is taken), and
  // HH:mm with optional seconds.
  const rawDate = typeof date === 'string' ? date.trim().slice(0, 10) : '';
  const rawTime = typeof time === 'string' ? time.trim() : '';
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
  const t = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(rawTime);
  if (!d || !t) return null;
  const dt = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]), 0, 0);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}


