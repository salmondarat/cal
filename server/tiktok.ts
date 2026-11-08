import fs from 'node:fs';
import path from 'node:path';
import { logDetail, logPublish } from './logger.ts';
import { absForRef, readyPublicUrls, postMediaRefs } from './public-media.ts';
import type { MediaRef, PlatformResult, ServerPost } from './posts.ts';
import { loadStore } from './store.ts';
import { freshAccessToken } from './oauth.ts';
import { buildCaption } from './graph.ts';
import { probeMediaStreams } from './media.ts';
import { PLATFORM_CHAR_LIMITS, sleep } from './posts.ts';

// ---------- TikTok publishing ----------

const TIKTOK_API = 'https://open.tiktokapis.com';
// TikTok wants chunks between 5 MB and 64 MB; the last chunk absorbs the
// trailing bytes and may reach 128 MB, so 16 MB keeps every chunk in range.
const TIKTOK_CHUNK_BYTES = 16 * 1024 * 1024;
const TIKTOK_MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024;
const TIKTOK_PHOTO_TITLE_LIMIT = 90;
const TIKTOK_IMAGE_TYPES = new Set(['image/jpeg', 'image/webp']);
// TikTok's upload endpoint only speaks these three video types.
const TIKTOK_VIDEO_CONTENT_TYPES: Record<string, string> = {
  'video/mp4': 'video/mp4',
  'video/quicktime': 'video/quicktime',
  'video/webm': 'video/webm',
};
const TIKTOK_FAIL_REASONS: Record<string, string> = {
  file_format_check_failed: 'TikTok does not accept this file format. Export it as MP4, MOV or WebM.',
  duration_check_failed: 'This video is longer than TikTok allows for this account.',
  frame_rate_check_failed: 'TikTok rejected the frame rate of this video.',
  picture_size_check_failed: 'TikTok rejected the resolution of this media (1080p maximum for photos).',
  video_pull_failed: 'TikTok could not download the video from your public link. Check the tunnel is reachable, then retry.',
  photo_pull_failed: 'TikTok could not download the photos from your public link. Check the tunnel is reachable, then retry.',
  url_ownership_unverified:
    'TikTok does not recognise the domain serving this media. Add it under your TikTok app settings (Products → URL Properties) and verify ownership, or publish the video instead — video uploads go byte-for-byte to TikTok and need no public link.',
  internal: 'TikTok reported a temporary server problem. Retry the publish.',
};

// TikTok's API-level error codes. The codes are stable and the messages are not
// meant for users ("Please review our integration guidelines at ..."), so the
// known ones become plain sentences and anything unknown keeps TikTok's own
// text as a last resort.
const TIKTOK_API_ERRORS: Record<string, string> = {
  unaudited_client_can_only_post_to_private_accounts:
    'TikTok only lets an app that has passed its audit post to public accounts. Until the audit passes, this TikTok account has to be private and the post stays private.',
  access_token_invalid:
    'TikTok rejected the access token. Reconnect TikTok under API Connections, then publish again.',
  invalid_access_token:
    'TikTok rejected the access token. Reconnect TikTok under API Connections, then publish again.',
  scope_not_granted:
    'The TikTok app is missing a scope this post needs. It needs video.upload and video.publish — check the app permissions in the TikTok developer portal.',
  user_not_found:
    'TikTok could not find the authorized account. Reconnect it under API Connections, then publish again.',
  user_not_authorize:
    'TikTok has not authorized this account for posting. Reconnect it under API Connections, then publish again.',
  rate_limit_reached:
    'TikTok is rate limiting this account right now. Wait a few minutes, then publish again.',
};

/**
 * Turns a TikTok API error into a sentence the operator can act on.
 * Unknown codes fall back to TikTok's own message so nothing is hidden.
 */
export function tiktokErrorSentence(code: string, rawMessage?: string): string {
  const known = TIKTOK_API_ERRORS[code];
  if (known) return known;
  return rawMessage || `TikTok could not complete this step (error code: ${code}).`;
}

async function tiktokRequest(path: string, token: string, body: unknown, scope: string): Promise<any> {
  const res = await fetch(`${TIKTOK_API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body),
  });
  let payload: any = {};
  try {
    payload = await res.json();
  } catch {
    logDetail(`TikTok ${scope} returned non-JSON`, res.status);
  }
  const code = String(payload?.error?.code || (res.ok ? 'ok' : `http_${res.status}`));
  if (!res.ok || code !== 'ok') {
    logPublish('provider-error', {
      scope,
      endpoint: path,
      httpStatus: res.status,
      error: code,
      detail: payload?.error?.message,
      logId: payload?.error?.log_id,
    });
    // No platform prefix here: finalizeStatus() already labels the row with the
    // platform name, so the sentence below should read on its own.
    throw new Error(tiktokErrorSentence(code, payload?.error?.message));
  }
  return payload?.data || {};
}

function tiktokUploadPlan(size: number): { chunkSize: number; totalChunkCount: number } {
  const chunkSize = Math.min(TIKTOK_CHUNK_BYTES, size);
  return { chunkSize, totalChunkCount: Math.max(1, Math.floor(size / chunkSize)) };
}

// Most public TikTok accounts can only post through an audited app, so the
// available levels differ per account; take the widest one TikTok offers here.
function pickTiktokPrivacyLevel(options: string[]): string {
  if (!options.length) return 'SELF_ONLY';
  return options.find((o) => o !== 'SELF_ONLY') || 'SELF_ONLY';
}

function tiktokPhotoTitle(caption: string): string {
  const firstLine = (caption.split('\n')[0] || caption).trim();
  if (firstLine.length <= TIKTOK_PHOTO_TITLE_LIMIT) return firstLine;
  return `${firstLine.slice(0, TIKTOK_PHOTO_TITLE_LIMIT - 1).trimEnd()}…`;
}

function tiktokPostedId(data: any): string | undefined {
  const ids = data?.publicaly_available_post_id || data?.publish_id || [];
  return Array.isArray(ids) ? ids.find((id: unknown) => typeof id === 'string' && id) : undefined;
}

async function waitTiktokPublish(publishId: string, token: string, timeoutMs: number): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    const data = await tiktokRequest('/v2/post/publish/status/fetch/', token, { publish_id: publishId }, 'tiktok/status');
    last = String(data.status || '').toUpperCase();
    if (last === 'PUBLISH_COMPLETE') return data;
    if (last === 'FAILED') {
      const reason = String(data.fail_reason || '');
      throw new Error(TIKTOK_FAIL_REASONS[reason] || `TikTok refused this post (${reason || 'unknown reason'}).`);
    }
    await sleep(3000);
  }
  throw new Error(`TikTok was still processing this post after ${Math.round(timeoutMs / 1000)}s (status: ${last || 'unknown'}).`);
}

// Videos are streamed straight from disk to TikTok, so unlike Instagram and
// Threads they do not need a public media URL at all.
async function tiktokSendVideo(abs: string, uploadUrl: string, size: number, contentType: string): Promise<void> {
  const { chunkSize, totalChunkCount } = tiktokUploadPlan(size);
  const handle = await fs.promises.open(abs, 'r');
  try {
    for (let index = 0; index < totalChunkCount; index++) {
      const start = index * chunkSize;
      // The final chunk carries the trailing bytes, which is why its length can
      // exceed chunkSize; the ranges must still cover the file exactly once.
      const end = index === totalChunkCount - 1 ? size : Math.min(start + chunkSize, size);
      const chunk = Buffer.allocUnsafe(end - start);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, start);
      if (bytesRead !== chunk.length) throw new Error('The video changed on disk while it was being uploaded to TikTok. Re-run the publish.');
      const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType, 'Content-Range': `bytes ${start}-${end - 1}/${size}` },
        body: chunk,
      });
      // 206 = stored, more chunks expected. 200/201 = the final chunk landed.
      if (res.status !== 200 && res.status !== 201 && res.status !== 206) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        logPublish('provider-error', { scope: 'tiktok/video-upload', httpStatus: res.status, detail, chunk: index + 1, totalChunkCount });
        throw new Error(`TikTok refused the video upload (HTTP ${res.status})${detail ? `: ${detail}` : ''}.`);
      }
      await res.body?.cancel?.();
      logPublish('tiktok-chunk-uploaded', { chunk: index + 1, totalChunkCount, bytes: bytesRead });
    }
  } finally {
    await handle.close();
  }
}

async function publishTikTokVideo(post: ServerPost, token: string, ref: MediaRef, caption: string, privacyLevel: string, username: string, creator: any): Promise<PlatformResult> {
  const started = Date.now();
  const abs = absForRef(ref);
  if (!abs) throw new Error(`"${ref.name}" is not in shared media storage, so it cannot be sent to TikTok.`);
  const st = await fs.promises.stat(abs);
  const contentType = TIKTOK_VIDEO_CONTENT_TYPES[ref.type];
  if (!contentType) throw new Error(`TikTok accepts MP4, MOV or WebM video, but "${ref.name}" is ${ref.type || 'an unknown type'}.`);
  if (st.size > TIKTOK_MAX_VIDEO_BYTES) {
    throw new Error(`"${ref.name}" is ${(st.size / 1024 / 1024).toFixed(0)} MB; TikTok takes videos up to 4 GB.`);
  }

  const maxSeconds = Number(creator.max_video_post_duration_sec) || 0;
  if (maxSeconds) {
    const info = await probeMediaStreams(abs, st);
    const seconds = Math.round(info?.duration || 0);
    if (seconds && seconds > maxSeconds) {
      throw new Error(`TikTok allows ${maxSeconds}-second videos on this account; "${ref.name}" is ${seconds} seconds. Trim the clip or remove TikTok from the post.`);
    }
  }

  const { chunkSize, totalChunkCount } = tiktokUploadPlan(st.size);
  const init = await tiktokRequest(
    '/v2/post/publish/video/init/',
    token,
    {
      post_info: { title: caption, privacy_level: privacyLevel },
      source_info: { source: 'FILE_UPLOAD', video_size: st.size, chunk_size: chunkSize, total_chunk_count: totalChunkCount },
    },
    'tiktok/video-init',
  );
  if (!init.publish_id || !init.upload_url) throw new Error('TikTok opened the post but returned no upload target.');
  logPublish('tiktok-init', {
    postId: post.id,
    publishId: init.publish_id,
    bytes: st.size,
    chunkSize,
    totalChunkCount,
    privacyLevel,
    media: ref.name,
  });

  await tiktokSendVideo(abs, init.upload_url, st.size, contentType);
  const done = await waitTiktokPublish(init.publish_id, token, Number(process.env.PUBLISH_VIDEO_TIMEOUT_MS || 600_000));
  const postId = tiktokPostedId(done);
  return {
    status: 'success',
    attemptedAt: new Date().toISOString(),
    platformPostId: postId || init.publish_id,
    containerId: init.publish_id,
    permalink: postId && username ? `https://www.tiktok.com/@${username}/video/${postId}` : undefined,
    profileUrl: username ? `https://www.tiktok.com/@${username}` : undefined,
    via: `TikTok ${username ? `@${username}` : 'upload'}`,
    durationMs: Date.now() - started,
  };
}

async function publishTikTokPhoto(post: ServerPost, token: string, refs: MediaRef[], caption: string, privacyLevel: string, username: string): Promise<PlatformResult> {
  const started = Date.now();
  const unusable = refs.filter((r) => !TIKTOK_IMAGE_TYPES.has(r.type));
  if (unusable.length) {
    throw new Error(
      `TikTok photo posts accept JPEG or WebP only, but ${unusable.map((r) => `"${r.name}"`).join(', ')} ${unusable.length === 1 ? 'is' : 'are'} not. Export them as JPEG, or publish a video instead.`,
    );
  }
  // Photos can only be pulled from a URL, so unlike video they need the tunnel
  // plus a matching verified domain in the TikTok app settings.
  const urls = await readyPublicUrls(refs);
  const init = await tiktokRequest(
    '/v2/post/publish/content/init/',
    token,
    {
      post_info: { title: tiktokPhotoTitle(caption), description: caption, privacy_level: privacyLevel, auto_add_music: true },
      source_info: { source: 'PULL_FROM_URL', photo_cover_index: 0, photo_images: urls },
      post_mode: 'DIRECT_POST',
      media_type: 'PHOTO',
    },
    'tiktok/photo-init',
  );
  if (!init.publish_id) throw new Error('TikTok accepted the photo post but returned no publish id.');
  logPublish('tiktok-init', { postId: post.id, publishId: init.publish_id, privacyLevel, photos: urls.length });

  const done = await waitTiktokPublish(init.publish_id, token, Number(process.env.PUBLISH_VIDEO_TIMEOUT_MS || 600_000));
  const postId = tiktokPostedId(done);
  return {
    status: 'success',
    attemptedAt: new Date().toISOString(),
    platformPostId: postId || init.publish_id,
    containerId: init.publish_id,
    permalink: postId && username ? `https://www.tiktok.com/@${username}/photo/${postId}` : undefined,
    profileUrl: username ? `https://www.tiktok.com/@${username}` : undefined,
    via: `TikTok ${username ? `@${username}` : 'photo'}`,
    durationMs: Date.now() - started,
  };
}

export async function publishTikTok(post: ServerPost): Promise<PlatformResult> {
  const store = loadStore();
  const conn = store.tiktok;
  if (!conn) throw new Error('TikTok is not connected on this machine anymore.');
  const token = await freshAccessToken('tiktok');
  const caption = buildCaption(post, 'tiktok');
  const refs = postMediaRefs(post);
  if (!refs.length) {
    throw new Error('TikTok cannot publish a text-only post — attach a video or an image, or remove TikTok from the post.');
  }

  const creator = await tiktokRequest('/v2/post/publish/creator_info/query/', token, {}, 'tiktok/creator-info');
  const privacyLevel = pickTiktokPrivacyLevel(Array.isArray(creator.privacy_level_options) ? creator.privacy_level_options.map(String) : []);
  const username = String(creator.creator_username || conn.accountNames?.[0] || '').replace(/^@/, '');

  const videoRef = refs.find((r) => r.type.startsWith('video/'));
  if (videoRef) return publishTikTokVideo(post, token, videoRef, caption, privacyLevel, username, creator);
  return publishTikTokPhoto(post, token, refs, caption, privacyLevel, username);
}

