import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { STORE_DIR, MEDIA_DIR, MAX_MEDIA_BYTES, MEDIA_MIME, GRAPH_VERSION } from './config.ts';
import { loadStore, saveStore } from './store.ts';
import { logDetail, logPublish, readPublishLog, LOG_FILE } from './logger.ts';
import { safeFolder, safeFileName } from './media.ts';
import { rootById, resolveInRoot, libraryMime } from './library.ts';
import { publicBaseUrl, probePublicMediaUrl, postMediaRefs, publicUrlForRef, absForRef, resolveMediaRef } from './public-media.ts';
import { graphRead, buildCaption, resolveInstagramTarget, readPermalink } from './graph.ts';
import { publishPost, removeFromPlatforms, SUPPORTED_PUBLISH, inFlight, SCHEDULE_TICK_MS, SCHEDULE_GRACE_MS, PUBLISH_MAX_ATTEMPTS } from './publisher.ts';
import { loadPosts, savePosts, upsertStoredPost, getStoredPost, localZone, computePublishAt } from './posts.ts';
import { PUBLISH_PLATFORMS, PLATFORM_NAMES } from './posts.ts';
import type { PlatformKey, ServerPost } from './posts.ts';
import { freshAccessToken } from './oauth.ts';

export const router = express.Router();

// ---------- Publishing API ----------

function sanitizeIncomingPost(body: any, existing?: ServerPost): { post?: ServerPost; error?: string } {
  const id = typeof body?.id === 'string' ? body.id.slice(0, 64) : '';
  if (!/^[A-Za-z0-9_.:-]{4,64}$/.test(id)) return { error: 'That post id is not valid.' };
  if (!Array.isArray(body?.platforms) || !body.platforms.length) return { error: 'Choose at least one channel.' };
  const platforms = body.platforms.filter((p: string): p is PlatformKey => PUBLISH_PLATFORMS.includes(p as PlatformKey));
  if (!platforms.length) return { error: 'None of the selected channels is supported.' };

  const publishAt = computePublishAt(body?.scheduledDate, body?.scheduledTime);
  if (!publishAt) return { error: 'Scheduled date and time must read as YYYY-MM-DD and HH:mm.' };

  const media = (Array.isArray(body?.media) ? body.media : []).slice(0, 20).map((item: any) => ({
    id: typeof item?.id === 'string' ? item.id.slice(0, 300) : '',
    name: typeof item?.name === 'string' ? item.name.slice(0, 200) : 'media',
    type: typeof item?.type === 'string' ? item.type : '',
    size: Number(item?.size) || 0,
    url: typeof item?.url === 'string' && item.url.length < 4000 ? item.url : '',
    folderDate: safeFolder(item?.folderDate) || undefined,
    libraryPath: typeof item?.libraryPath === 'string' ? item.libraryPath.slice(0, 500) : undefined,
    libraryRoot: typeof item?.libraryRoot === 'string' ? item.libraryRoot.slice(0, 200) : undefined,
    libraryRootId: typeof item?.libraryRootId === 'string' ? item.libraryRootId.slice(0, 80) : undefined,
    duration: Number(item?.duration) || undefined,
  }));

  const status = body?.status === 'draft' ? 'draft' : 'scheduled';
  const now = new Date().toISOString();
  const post: ServerPost = {
    id,
    title: typeof body?.title === 'string' ? body.title.slice(0, 200) : 'Untitled Social Campaign',
    campaignName: typeof body?.campaignName === 'string' ? body.campaignName.slice(0, 200) : undefined,
    scheduledDate: String(body.scheduledDate),
    scheduledTime: String(body.scheduledTime),
    platforms,
    format: ['image', 'video', 'carousel', 'text'].includes(body?.format) ? body.format : 'image',
    media,
    baseCaption: typeof body?.baseCaption === 'string' ? body.baseCaption.slice(0, 20000) : '',
    baseHashtags: (Array.isArray(body?.baseHashtags) ? body.baseHashtags : []).filter((t: any) => typeof t === 'string').map((t: string) => t.slice(0, 100)),
    platformOverrides: body?.platformOverrides && typeof body.platformOverrides === 'object' ? body.platformOverrides : {},
    platformAccounts: body?.platformAccounts && typeof body.platformAccounts === 'object' ? body.platformAccounts : existing?.platformAccounts,
    status,
    createdAt: existing?.createdAt || (typeof body?.createdAt === 'string' ? body.createdAt : now),
    updatedAt: now,
    publishAt,
    timezone: localZone(),
    results: existing?.results,
    // An edit means the human took control: clear the retry timer, and give a
    // previously failed post its full attempt budget back.
    attempts: existing && ['failed', 'partial'].includes(existing.status) && status === 'scheduled' ? 0 : existing?.attempts || 0,
    nextTryAt: undefined,
    lastError: existing?.lastError,
    publishedAt: existing?.publishedAt,
    deletedAt: existing?.deletedAt,
  };
  return { post };
}

function postWithDiagnostics(post: ServerPost) {
  const refs = postMediaRefs(post);
  const warnings: string[] = [];
  for (const ref of refs) {
    if (ref.kind === 'missing') warnings.push(`"${ref.name}" is not in shared media storage — re-upload it or pick it from the media library before publishing.`);
  }
  if (!refs.length && postNeedsMedia(post)) warnings.push('No media attached — every channel except a Threads Text Thread needs at least one file.');
  if (postNeedsMedia(post) && !publicBaseUrl()) warnings.push('No public web address configured — set PUBLIC_MEDIA_BASE_URL or APP_URL to your tunnel/domain.');
  for (const platform of post.platforms) {
    try {
      buildCaption(post, platform);
    } catch (err: any) {
      warnings.push(err?.message || `${PLATFORM_NAMES[platform]} caption is too long.`);
    }
    if (!SUPPORTED_PUBLISH.includes(platform)) warnings.push(`${PLATFORM_NAMES[platform]} is scheduled but not sent by this build.`);
  }
  return { ...post, mediaRefs: refs.map((r) => ({ name: r.name, kind: r.kind })), warnings };
}

// Single-post creation for API/agent clients. Same body as a sync entry,
// with two additions: a media item may carry inline `data` (a base64 data
// URL, up to the 4 MB JSON body limit) which is stored to today's media
// folder first, and `publish: true` sends the post immediately instead of
// waiting for its scheduled time. Larger files should be uploaded first
// (POST /api/imports or /api/storage/media) and referenced by
// folderDate+name or library fields.
const MIME_TO_MEDIA_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

router.post('/api/posts', (req, res) => {
  const body = req.body || {};

  // Fail fast before touching storage: this build only sends to
  // SUPPORTED_PUBLISH, so publish:true on an all-unsupported post would
  // otherwise create a doomed post and orphan its inline media files.
  if (body.publish === true) {
    const requested: PlatformKey[] = (Array.isArray(body.platforms) ? body.platforms : []).filter(
      (p: unknown): p is PlatformKey => PUBLISH_PLATFORMS.includes(p as PlatformKey),
    );
    if (!requested.some((p) => SUPPORTED_PUBLISH.includes(p))) {
      const names = requested.length ? requested.map((p) => PLATFORM_NAMES[p]).join(' and ') : 'those channels';
      return res.status(400).json({
        error: `This build cannot publish to ${names} yet. Drop publish:true to schedule it, or choose ${SUPPORTED_PUBLISH.map((p) => PLATFORM_NAMES[p]).join(' or ')}.`,
      });
    }
  }

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayFolder = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const mediaInput = Array.isArray(body.media) ? body.media.slice(0, 20) : [];
  const resolvedMedia: any[] = [];
  for (const item of mediaInput) {
    if (item && typeof item.data === 'string' && item.data.includes(',')) {
      const [meta, b64] = item.data.split(',');
      const mime = meta.match(/data:([^;]+)/)?.[1] || '';
      const ext = MIME_TO_MEDIA_EXT[mime];
      if (!ext) {
        return res.status(400).json({ error: 'Inline media must be jpeg, png, webp, gif, mp4, webm or mov.' });
      }
      const buf = Buffer.from(b64.slice(0, item.data.length), 'base64');
      if (!buf.length) return res.status(400).json({ error: 'That inline media was empty.' });
      if (buf.length > MAX_MEDIA_BYTES) return res.status(413).json({ error: 'That file is too large. Choose one under 1 GB.' });
      const dir = path.join(MEDIA_DIR, todayFolder);
      fs.mkdirSync(dir, { recursive: true });
      const baseName = safeFileName(item.name || `upload-${Date.now()}`) || `upload-${Date.now()}`;
      const parsed = path.parse(baseName);
      let finalName = parsed.ext ? baseName : `${baseName}${ext}`;
      for (let i = 1; fs.existsSync(path.join(dir, finalName)); i++) {
        finalName = `${safeFileName(`${parsed.name || baseName}-${i}${ext}`) || `upload-${Date.now()}-${i}${ext}`}`;
      }
      fs.writeFileSync(path.join(dir, finalName), buf);
      resolvedMedia.push({
        id: `${todayFolder}/${finalName}`,
        name: finalName,
        type: MEDIA_MIME[ext],
        size: buf.length,
        url: `/api/storage/media/file?date=${todayFolder}&name=${encodeURIComponent(finalName)}`,
        folderDate: todayFolder,
      });
    } else {
      resolvedMedia.push(item);
    }
  }

  const { post, error } = sanitizeIncomingPost({ ...body, media: resolvedMedia });
  if (!post) return res.status(400).json({ error });
  if (getStoredPost(post.id)) {
    return res.status(409).json({ error: 'A post with that id already exists. Use PUT /api/posts/:id to edit it.' });
  }
  const saved = upsertStoredPost(post);

  if (body.publish === true) {
    const started = !inFlight.has(saved.id);
    if (started) void publishPost(saved.id, 'manual').catch((err) => logDetail('instant publish crashed', err));
    return res.status(201).json({ post: postWithDiagnostics(saved), publish: { started, status: started ? 'publishing' : 'already publishing' } });
  }
  res.status(201).json({ post: postWithDiagnostics(saved) });
});

router.get('/api/posts', (_req, res) => {
  const posts = loadPosts().map(postWithDiagnostics);
  res.json({ posts, timezone: localZone(), serverTime: new Date().toISOString(), scheduler: { tickSeconds: SCHEDULE_TICK_MS / 1000, graceMinutes: SCHEDULE_GRACE_MS / 60_000, maxAttempts: PUBLISH_MAX_ATTEMPTS, supported: SUPPORTED_PUBLISH } });
});

router.get('/api/posts/:id', (req, res) => {
  const post = getStoredPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'That post is no longer in the schedule.' });
  res.json(postWithDiagnostics(post));
});

router.put('/api/posts/:id', (req, res) => {
  const existing = getStoredPost(req.params.id);
  const { post, error } = sanitizeIncomingPost(req.body, existing);
  if (!post) return res.status(400).json({ error });
  const saved = upsertStoredPost(post);
  logPublish(existing ? 'post-updated' : 'post-created', {
    postId: saved.id,
    status: saved.status,
    publishAt: saved.publishAt,
    platforms: saved.platforms,
    warnings: postWithDiagnostics(saved).warnings,
  });
  res.json(postWithDiagnostics(saved));
});

router.post('/api/posts/sync', (req, res) => {
  const incoming = Array.isArray(req.body?.posts) ? req.body.posts : [];
  const known = new Set(loadPosts().map((p) => p.id));
  const imported: ServerPost[] = [];
  const skipped: string[] = [];
  for (const body of incoming) {
    const { post, error } = sanitizeIncomingPost(body, getStoredPost(body?.id));
    if (!post) {
      skipped.push(`${body?.id || 'unknown'}: ${error}`);
      continue;
    }
    if (known.has(post.id)) continue;
    imported.push(upsertStoredPost(post));
  }
  logPublish('posts-imported', { count: imported.length, skipped: skipped.length });
  res.json({ imported: imported.map((p) => p.id), skipped, posts: loadPosts().map(postWithDiagnostics) });
});

router.delete('/api/posts/:id', (req, res) => {
  const post = getStoredPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'That post is no longer in the schedule.' });
  const live = Object.entries(post.results || {}).filter(([, r]) => r.status === 'success' && !r.deletedAt);
  savePosts(loadPosts().filter((p) => p.id !== post.id));
  logPublish('post-removed', { postId: post.id, liveOnPlatforms: live.map(([p]) => p) });
  res.json({
    removed: post.id,
    stillLiveOn: live.map(([platform, r]) => ({ platform, permalink: r.permalink, platformPostId: r.platformPostId })),
    note: live.length ? 'Removing the schedule does not delete what is already live on the platforms. Use Remove from platforms first.' : undefined,
  });
});

// Runs every pre-flight check a publish would do, without sending anything.
function effectiveFormat(post: ServerPost, platform: PlatformKey): string {
  return post.platforms.includes(platform) ? post.platformOverrides?.[platform]?.format || post.format : post.format;
}

// A post needs media unless every target is Threads in Text Thread format.
function postNeedsMedia(post: ServerPost): boolean {
  return post.platforms.some((p) => !(p === 'threads' && effectiveFormat(post, p) === 'text'));
}

async function validatePost(post: ServerPost) {
  const checks: { label: string; ok: boolean; detail: string }[] = [];
  const refs = postMediaRefs(post);
  const needsMedia = postNeedsMedia(post);
  const textTargets = post.platforms.some((p) => p === 'threads' && effectiveFormat(post, p) === 'text');

  const missing = refs.filter((r) => r.kind === 'missing');
  if (!needsMedia) {
    checks.push({ label: 'Media files', ok: true, detail: 'Text Thread — no file needed.' });
  } else {
    checks.push({
      label: 'Media files',
      ok: refs.length > 0 && missing.length === 0,
      detail: refs.length
        ? missing.length
          ? `${missing.length} of ${refs.length} file(s) are not on shared storage: ${missing.map((m) => m.name).join(', ')}`
          : `${refs.length} file(s) ready (${refs.map((r) => r.kind).join(', ')})`
        : textTargets
          ? 'Text Thread is Threads-only — the other channels need at least one file.'
          : post.format === 'text'
            ? 'Instagram cannot take a text-only post — attach media or remove Instagram from the post.'
            : 'No media attached.',
    });
  }

  const urls: string[] = [];
  let urlCheckOk = refs.length > 0 && missing.length === 0;
  let urlDetail = 'No media to serve.';
  for (const ref of refs) {
    const { url, error } = publicUrlForRef(ref);
    if (!url) {
      urlCheckOk = false;
      urlDetail = error || 'No public URL.';
      break;
    }
    urls.push(url);
    if (publicBaseUrl() && url.startsWith(publicBaseUrl()!)) {
      const probe = await probePublicMediaUrl(url);
      if (!probe.ok) {
        urlCheckOk = false;
        urlDetail = `"${ref.name}" — ${probe.error}`;
        break;
      }
      urlDetail = `${urls.length} file(s) downloadable by the platform through ${publicBaseUrl()}`;
    }
  }
  if (!needsMedia && !refs.length) {
    checks.push({ label: 'Public download', ok: true, detail: 'Nothing to serve — a Text Thread publishes without a public URL.' });
  } else {
    checks.push({ label: 'Public download', ok: urlCheckOk && urls.length > 0, detail: urlDetail });
  }

  for (const platform of post.platforms) {
    if (!SUPPORTED_PUBLISH.includes(platform)) {
      checks.push({ label: `${PLATFORM_NAMES[platform]}`, ok: false, detail: 'Not implemented in this build; nothing will be sent.' });
      continue;
    }
    try {
      const caption = buildCaption(post, platform);
      if (platform === 'instagram') {
        const target = await resolveInstagramTarget(post);
        let accountNote = '';
        let reachable = true;
        try {
          // Meta's IG User node exposes no account-type field (the documented
          // list is username, name, biography, website, …), so asking for
          // user_type made this read fail outright and Instagram showed as
          // unreachable on every Check.
          const me = await graphRead(`https://graph.instagram.com/${GRAPH_VERSION}/${target.igUserId}?fields=username,name&access_token=${encodeURIComponent(target.token)}`);
          accountNote = me.username ? `; read as @${me.username}` : '; /me returned no username';
          if (me.username) logPublish('instagram-account-read', { postId: post.id, username: me.username, name: me.name || null });
        } catch (err: any) {
          reachable = false;
          accountNote = `; /me read failed: ${err?.message || 'unknown error'}`;
          logPublish('instagram-account-read-failed', { postId: post.id, error: err?.message });
        }
        checks.push({
          label: 'Instagram',
          ok: reachable,
          detail: `${target.accountName} via ${target.via}${accountNote}; caption ${caption.length} characters`,
        });
      } else {
        const store = loadStore();
        if (!store.threads?.accountIds?.[0]) throw new Error('Threads is not connected on this machine.');
        const token = await freshAccessToken('threads');
        let accountNote = '';
        try {
          const me = await graphRead(`https://graph.threads.net/v1.0/${store.threads.accountIds[0]}?fields=id,username&access_token=${encodeURIComponent(token)}`);
          accountNote = me.username ? `; read as @${me.username}` : '; /me returned no username';
        } catch (err: any) {
          accountNote = `; /me read failed: ${err?.message || 'unknown error'}`;
          logPublish('threads-account-read-failed', { postId: post.id, error: err?.message });
        }
        checks.push({ label: 'Threads', ok: !accountNote.includes('failed'), detail: `${store.threads.accountNames[0]}${accountNote}; caption ${caption.length} characters` });
      }
    } catch (err: any) {
      checks.push({ label: PLATFORM_NAMES[platform] || platform, ok: false, detail: err?.message || 'Not ready.' });
    }
  }

  const ready = checks.every((c) => c.ok);
  logPublish('validate', { postId: post.id, ready, failures: checks.filter((c) => !c.ok).map((c) => `${c.label}: ${c.detail}`) });
  return { ready, checks, mediaCount: refs.length, publicBaseUrl: publicBaseUrl(), timezone: localZone(), publishAt: post.publishAt };
}

// Clears one channel's result so it can be sent again (e.g. a delivery that
// reported success but never appeared, or a post deleted outside this app).
router.post('/api/posts/:id/reset-platform', (req, res) => {
  const post = getStoredPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'That post is no longer in the schedule.' });
  const platform = req.body?.platform as PlatformKey;
  if (!post.platforms.includes(platform)) return res.status(400).json({ error: 'That channel is not part of this post.' });
  const results = { ...(post.results || {}) };
  delete results[platform];
  const delivered = post.platforms.filter((p) => results[p]?.status === 'success' && !results[p]?.deletedAt);
  const status = delivered.length === post.platforms.length ? 'published' : delivered.length ? 'partial' : 'scheduled';
  const next = upsertStoredPost({
    ...post,
    results,
    status,
    attempts: 0,
    nextTryAt: undefined,
    lastError: undefined,
    deletedAt: undefined,
    updatedAt: new Date().toISOString(),
  });
  logPublish('platform-reset', { postId: post.id, platform, status });
  res.json(postWithDiagnostics(next));
});

// Backfills permalinks for posts whose link was not readable at publish time.
// Threads has no per-post link in its API, so it gets a profile URL instead.
router.post('/api/posts/:id/refresh-links', async (req, res) => {
  const post = getStoredPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'That post is no longer in the schedule.' });
  const results = { ...(post.results || {}) };
  const updated: string[] = [];

  const igResult = results.instagram;
  if (igResult?.status === 'success' && igResult.platformPostId) {
    try {
      const target = await resolveInstagramTarget(post);
      const link = await readPermalink(
        `https://graph.instagram.com/${GRAPH_VERSION}/${igResult.platformPostId}?fields=permalink&access_token=${encodeURIComponent(target.token)}`,
        1,
      );
      results.instagram = {
        ...igResult,
        permalink: link || igResult.permalink,
        profileUrl: igResult.profileUrl || (target.accountName ? `https://www.instagram.com/${target.accountName.replace(/^@/, '')}` : undefined),
      };
      if (link) updated.push('instagram');
    } catch (err: any) {
      logPublish('refresh-link-failed', { postId: post.id, platform: 'instagram', error: err?.message });
    }
  }

  const threadsResult = results.threads;
  if (threadsResult?.status === 'success' && !threadsResult.profileUrl) {
    const handle = (loadStore().threads?.accountNames?.[0] || '').replace(/^@/, '');
    if (handle) results.threads = { ...threadsResult, profileUrl: `https://www.threads.net/@${handle}` };
  }

  const next = upsertStoredPost({ ...post, results, updatedAt: new Date().toISOString() });
  logPublish('links-refreshed', { postId: post.id, updated });
  res.json({ post: postWithDiagnostics(next), updated });
});

router.post('/api/posts/:id/validate', async (req, res) => {
  const post = getStoredPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'That post is no longer in the schedule.' });
  try {
    res.json(await validatePost(post));
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Validation did not finish.' });
  }
});

router.post('/api/posts/:id/publish', async (req, res) => {  const post = getStoredPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'That post is no longer in the schedule.' });
  if (inFlight.has(post.id)) return res.status(409).json({ error: 'This post is already being published. Watch its status.' });
  const platforms: PlatformKey[] = Array.isArray(req.body?.platforms)
    ? req.body.platforms.filter((p: unknown): p is PlatformKey => post.platforms.includes(p as PlatformKey))
    : post.platforms;
  if (!platforms.length) return res.status(400).json({ error: 'Pick at least one channel to publish.' });
  if (!platforms.some((p) => SUPPORTED_PUBLISH.includes(p))) {
    return res.status(400).json({
      error: `This build cannot publish to ${platforms.map((p) => PLATFORM_NAMES[p]).join(' and ')} yet. Choose ${SUPPORTED_PUBLISH.map((p) => PLATFORM_NAMES[p]).join(' or ')}.`,
    });
  }

  res.status(202).json({ started: true, postId: post.id, platforms, status: 'publishing' });
  void publishPost(post.id, 'manual').catch((err) => logDetail('manual publish crashed', err));
});

router.post('/api/posts/:id/unpublish', async (req, res) => {
  try {
    const next = await removeFromPlatforms(req.params.id);
    res.json(postWithDiagnostics(next));
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'The platform could not remove this post.' });
  }
});

router.get('/api/publish/log', (req, res) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 80));
  const postId = typeof req.query.postId === 'string' ? req.query.postId : undefined;
  res.json({ entries: readPublishLog(limit, postId), file: LOG_FILE });
});

router.get('/api/publish/readiness', async (_req, res) => {
  const base = publicBaseUrl();
  const store = loadStore();
  // /api/gate/status is one of the paths the password gate always lets through,
  // so this measures the tunnel rather than our own auth. Probing /api/health
  // here would read a 401 as "unreachable" whenever APP_PASSWORD is set.
  const probe = base ? await probePublicMediaUrl(`${base}/api/gate/status`) : { ok: false, error: 'no public address configured' };
  const accounts = Object.values(store.instagramAccounts || {});
  res.json({
    publicBaseUrl: base,
    publicReachable: probe.ok,
    publicProbeError: probe.error,
    publicProbeStatus: probe.status,
    timezone: localZone(),
    serverTime: new Date().toISOString(),
    scheduler: { tickSeconds: SCHEDULE_TICK_MS / 1000, graceMinutes: SCHEDULE_GRACE_MS / 60_000, maxAttempts: PUBLISH_MAX_ATTEMPTS, supported: SUPPORTED_PUBLISH },
    accounts: {
      instagram: accounts.map((a) => ({ id: a.accountIds[0], name: a.accountNames[0], expiresAt: a.expiresAt })),
      threads: store.threads ? { id: store.threads.accountIds[0], name: store.threads.accountNames[0], expiresAt: store.threads.expiresAt } : null,
    },
    logFile: LOG_FILE,
  });
});
