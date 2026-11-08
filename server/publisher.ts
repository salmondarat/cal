import { logDetail, logPublish } from './logger.ts';
import { freshAccessToken } from './oauth.ts';
import { publishInstagram, publishThreads, deleteInstagramMedia, deleteThreadsPost } from './graph.ts';
import { publishTikTok } from './tiktok.ts';
import { computePublishAt, getStoredPost, upsertStoredPost, localZone, sleep, loadPosts, RETRY_BACKOFF_MS, PLATFORM_NAMES } from './posts.ts';
import { postMediaRefs } from './public-media.ts';
import type { PlatformKey, ServerPost, PlatformResult } from './posts.ts';

// ---------- Publishing: orchestration ----------

export const SUPPORTED_PUBLISH: PlatformKey[] = ['instagram', 'threads', 'tiktok'];
export const inFlight = new Set<string>();

async function publishOnePlatform(post: ServerPost, platform: PlatformKey): Promise<PlatformResult> {
  if (!SUPPORTED_PUBLISH.includes(platform)) {
    return {
      status: 'skipped',
      attemptedAt: new Date().toISOString(),
      error: `Publishing to ${PLATFORM_NAMES[platform]} is not implemented in this build, so nothing was sent there.`,
    };
  }
  try {
    if (platform === 'instagram') return await publishInstagram(post);
    if (platform === 'threads') return await publishThreads(post);
    return await publishTikTok(post);
  } catch (err: any) {
    const message = err?.message ? String(err.message) : 'unknown error';
    logDetail(`publish to ${platform} failed`, message);
    return { status: 'failed', attemptedAt: new Date().toISOString(), error: message };
  }
}

function finalizeStatus(post: ServerPost): ServerPost {
  const results = post.results || {};
  const attempted = post.platforms.filter((p) => results[p]);
  const succeeded = attempted.filter((p) => results[p].status === 'success');
  const skipped = attempted.filter((p) => results[p].status === 'skipped');
  const failed = attempted.filter((p) => results[p].status === 'failed');
  const sentSomewhere = succeeded.length > 0;

  if (failed.length === 0 && succeeded.length === post.platforms.length) {
    post.status = 'published';
    post.publishedAt = post.publishedAt || new Date().toISOString();
    post.lastError = undefined;
    post.nextTryAt = undefined;
  } else if (sentSomewhere && failed.length) {
    post.status = 'partial';
    post.lastError = failed.map((p) => `${PLATFORM_NAMES[p]}: ${results[p].error}`).join(' | ');
  } else if (failed.length) {
    post.status = 'failed';
    post.lastError = failed.map((p) => `${PLATFORM_NAMES[p]}: ${results[p].error}`).join(' | ');
  } else {
    post.status = skipped.length === post.platforms.length ? 'failed' : 'partial';
    post.lastError = skipped.map((p) => `${PLATFORM_NAMES[p]}: ${results[p].error || 'not sent'}`).join(' | ');
  }
  return post;
}

export async function publishPost(postId: string, trigger: 'manual' | 'scheduler' | 'retry'): Promise<ServerPost | null> {
  if (inFlight.has(postId)) {
    logPublish('publish-skipped-busy', { postId, trigger });
    return getStoredPost(postId) || null;
  }
  const initial = getStoredPost(postId);
  if (!initial) return null;
  inFlight.add(postId);

  let post: ServerPost = { ...initial, status: 'publishing', startedAt: new Date().toISOString(), attempts: (initial.attempts || 0) + 1, updatedAt: new Date().toISOString() };
  upsertStoredPost(post);
  logPublish('publish-start', { postId, trigger, platforms: post.platforms, attempt: post.attempts, format: post.format, files: postMediaRefs(post).map((r) => `${r.kind}:${r.name}`) });

  const results: Record<string, PlatformResult> = { ...(post.results || {}) };
  try {
    for (const platform of post.platforms) {
      if (results[platform]?.status === 'success') {
        logPublish('platform-already-published', { postId, platform, platformPostId: results[platform].platformPostId });
        continue;
      }
      const current = getStoredPost(postId)!;
      current.results = results;
      const result = await publishOnePlatform(current, platform);
      results[platform] = result;
      post = { ...post, results: { ...results } };
      upsertStoredPost(post);
      logPublish(result.status === 'success' ? 'platform-success' : 'platform-failed', {
        postId,
        platform,
        status: result.status,
        platformPostId: result.platformPostId,
        permalink: result.permalink,
        via: result.via,
        durationMs: result.durationMs,
        error: result.error,
      });
    }
  } finally {
    inFlight.delete(postId);
  }

  post = finalizeStatus({ ...post, startedAt: undefined });
  const failures = post.platforms.filter((p) => post.results?.[p]?.status === 'failed');
  if (failures.length && post.attempts < 3 && (post.status === 'failed' || post.status === 'partial')) {
    post.nextTryAt = new Date(Date.now() + RETRY_BACKOFF_MS[Math.min(post.attempts - 1, RETRY_BACKOFF_MS.length - 1)]).toISOString();
  } else {
    post.nextTryAt = undefined;
  }
  upsertStoredPost(post);
  logPublish('publish-finish', { postId, status: post.status, attempts: post.attempts, nextTryAt: post.nextTryAt, error: post.lastError });
  return post;
}

export async function removeFromPlatforms(postId: string): Promise<ServerPost> {
  const post = getStoredPost(postId);
  if (!post) throw new Error('That post is no longer in the schedule.');
  const results = { ...(post.results || {}) };
  const problems: string[] = [];
  for (const platform of post.platforms) {
    const result = results[platform];
    if (!result || result.status !== 'success' || !result.platformPostId) continue;
    try {
      if (platform === 'instagram') await deleteInstagramMedia(post, result);
      else if (platform === 'threads') await deleteThreadsPost(result);
      else throw new Error(`${PLATFORM_NAMES[platform]} cannot be deleted through this app.`);
      results[platform] = { ...result, deletedAt: new Date().toISOString(), status: 'skipped', error: 'Removed from the platform.', permalink: undefined };
      logPublish('platform-deleted', { postId, platform, platformPostId: result.platformPostId });
    } catch (err: any) {
      problems.push(`${PLATFORM_NAMES[platform]}: ${err?.message || 'delete failed'}`);
      logPublish('platform-delete-failed', { postId, platform, error: err?.message });
    }
  }
  const next: ServerPost = {
    ...post,
    results,
    status: problems.length ? post.status : 'draft',
    deletedAt: problems.length ? post.deletedAt : new Date().toISOString(),
    lastError: problems.length ? problems.join(' | ') : undefined,
    nextTryAt: undefined,
    updatedAt: new Date().toISOString(),
  };
  return upsertStoredPost(next);
}

// ---------- Scheduler ----------

export const SCHEDULE_TICK_MS = Number(process.env.SCHEDULE_TICK_SECONDS || 20) * 1000;
export const SCHEDULE_GRACE_MS = Number(process.env.SCHEDULE_GRACE_MINUTES || 120) * 60_000;

// Humanized scheduling: when a post comes due, hold it a random 0..N minutes
// (PUBLISH_JITTER_MINUTES, 0 = off) so the platform timestamp is not exactly
// the scheduled minute. The hold is assigned once per post and survives
// restarts implicitly — a new process just re-rolls a fresh hold.
const jitterHolds = new Map<string, number>();

function jitterHoldMs(): number {
  const minutes = Math.max(0, Number(process.env.PUBLISH_JITTER_MINUTES || 0));
  return minutes * 60_000;
}
export const PUBLISH_MAX_ATTEMPTS = Number(process.env.PUBLISH_MAX_ATTEMPTS || 3);
const STALE_PUBLISHING_MS = 10 * 60_000;
let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerRunning = false;

export function duePosts(now: number): { post: ServerPost; lateMs: number }[] {
  const out: { post: ServerPost; lateMs: number }[] = [];
  for (const post of loadPosts()) {
    if (post.status === 'draft') continue;
    const dueAt = Date.parse(post.publishAt);
    if (Number.isNaN(dueAt)) continue;
    const lateMs = now - dueAt;
    if (post.status === 'publishing') {
      const startedAt = Date.parse(post.startedAt || '');
      if (Number.isNaN(startedAt) || now - startedAt > STALE_PUBLISHING_MS) out.push({ post, lateMs });
      continue;
    }
    if (post.status === 'scheduled') {
      if (lateMs >= 0) out.push({ post, lateMs });
      continue;
    }
    if ((post.status === 'failed' || post.status === 'partial') && post.nextTryAt && now >= Date.parse(post.nextTryAt) && post.attempts < PUBLISH_MAX_ATTEMPTS) {
      out.push({ post, lateMs });
    }
  }
  return out;
}

export async function schedulerTick(): Promise<void> {
  if (schedulerRunning) return;
  schedulerRunning = true;
  const now = Date.now();
  try {
    for (const { post, lateMs } of duePosts(now)) {
      if (inFlight.has(post.id)) continue;
      if (post.status === 'scheduled' && lateMs > SCHEDULE_GRACE_MS) {
        const lateMinutes = Math.round(lateMs / 60_000);
        upsertStoredPost({
          ...post,
          status: 'failed',
          lastError: `Scheduled window passed — the app was offline ${lateMinutes} minutes past ${post.scheduledTime}, so publishing was skipped. Press Publish to send it now.`,
          nextTryAt: undefined,
          updatedAt: new Date().toISOString(),
        });
        logPublish('missed-window', { postId: post.id, lateMs, graceMs: SCHEDULE_GRACE_MS });
        continue;
      }
      const jitterWindow = jitterHoldMs();
      if (jitterWindow > 0 && post.status === 'scheduled') {
        const heldUntil = jitterHolds.get(post.id);
        if (heldUntil === undefined) {
          jitterHolds.set(post.id, now + Math.floor(Math.random() * jitterWindow));
          continue;
        }
        if (now < heldUntil) continue;
        jitterHolds.delete(post.id);
      }
      await publishPost(post.id, post.attempts > 0 ? 'retry' : 'scheduler');
    }
  } catch (err) {
    logDetail('scheduler tick failed', err);
    logPublish('scheduler-error', { error: err instanceof Error ? err.message : String(err) });
  } finally {
    schedulerRunning = false;
  }
}

export function startScheduler() {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => void schedulerTick(), SCHEDULE_TICK_MS);
  setTimeout(() => void schedulerTick(), 4000);
  logPublish('scheduler-start', {
    tickSeconds: SCHEDULE_TICK_MS / 1000,
    graceMinutes: SCHEDULE_GRACE_MS / 60_000,
    maxAttempts: PUBLISH_MAX_ATTEMPTS,
    timezone: localZone(),
    supported: SUPPORTED_PUBLISH,
  });
}

