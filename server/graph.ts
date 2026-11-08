import { GRAPH_VERSION } from './config.ts';
import { loadStore, saveStore } from './store.ts';
import { logDetail, logPublish } from './logger.ts';
import { freshAccessToken, needsRefresh } from './oauth.ts';
import type { StoredConnection } from './store.ts';
import { postMediaRefs, publicUrlForRef, readyPublicUrls } from './public-media.ts';
import { sleep } from './posts.ts';
import { PLATFORM_CHAR_LIMITS, PLATFORM_NAMES } from './posts.ts';
import type { PlatformKey, PlatformResult, ServerPost } from './posts.ts';

// ---------- Publishing: caption assembly ----------

export function buildCaption(post: ServerPost, platform: PlatformKey): string {
  const override = post.platformOverrides?.[platform];
  const caption = typeof override?.caption === 'string' ? override.caption : post.baseCaption;
  const tags: string[] = Array.isArray(override?.hashtags) ? override.hashtags : post.baseHashtags || [];
  const cleanedTags = tags.filter((t) => typeof t === 'string' && t.trim().length > 1);
  const body = (caption || '').trim();
  const text = body && cleanedTags.length ? `${body}\n\n${cleanedTags.join(' ')}` : body || cleanedTags.join(' ');
  const limit = PLATFORM_CHAR_LIMITS[platform];
  if (text.length > limit) {
    throw new Error(`${PLATFORM_NAMES[platform]} allows ${limit} characters; this caption is ${text.length}. Shorten the caption or hashtags.`);
  }
  return text;
}

// ---------- Publishing: Graph API helpers ----------

export async function graphPostForm(url: string, params: Record<string, string>, scope = 'graph'): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const json: any = await res.json().catch(() => ({}));
  if (json.error) {
    const e = json.error;
    const detail = [
      e.code ? `code ${e.code}` : '',
      e.error_subcode ? `subcode ${e.error_subcode}` : '',
      e.error_data && Object.keys(e.error_data).length ? `data ${JSON.stringify(e.error_data)}` : '',
      e.fbtrace_id ? `trace ${e.fbtrace_id}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    logPublish('provider-error', {
      scope,
      endpoint: url.replace(/\d{8,}/g, ':id'),
      httpStatus: res.status,
      error: e.message,
      detail,
    });
    throw new Error(`${e.message || 'The platform rejected the request.'}${detail ? ` (${detail})` : ''}`);
  }
  return json;
}

export async function graphDelete(url: string): Promise<any> {
  const res = await fetch(url, { method: 'DELETE' });
  const json: any = await res.json().catch(() => ({}));
  if (json.error) throw new Error(json.error?.message || 'The platform could not delete this post.');
  return json;
}

export async function graphRead(url: string): Promise<any> {
  const res = await fetch(url);
  const json: any = await res.json().catch(() => ({}));
  if (json.error) throw new Error(json.error?.message || 'The platform did not answer this request.');
  return json;
}

// Permalinks are often not readable in the first seconds after publishing.
export async function readPermalink(url: string, attempts = 4): Promise<string | undefined> {
  let lastError: string | undefined;
  let returnedFields: string | undefined;
  for (let i = 0; i < attempts; i++) {
    try {
      const json = await graphRead(url);
      if (json.permalink) return json.permalink;
      returnedFields = Object.keys(json).join(',') || '(empty)';
    } catch (err: any) {
      lastError = err?.message || String(err);
    }
    if (i < attempts - 1) await sleep(2500);
  }
  logPublish('permalink-unavailable', {
    endpoint: url.split('?')[0].replace(/\d{8,}/g, ':id'),
    error: lastError,
    returnedFields,
  });
  return undefined;
}

export async function instagramTokenFor(conn: StoredConnection): Promise<string> {
  if (!needsRefresh(conn)) return conn.accessToken;
  const res = await fetch(
    `https://graph.instagram.com/access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(conn.accessToken)}`,
  );
  const next: any = await res.json();
  if (next.error || next.error_message || !next.access_token) {
    logDetail('Instagram token refresh failed', next.error_message || next.error?.message);
    throw new Error('We could not renew your Instagram session. Reconnect Instagram to continue.');
  }
  conn.accessToken = next.access_token;
  conn.expiresAt = Date.now() + (next.expires_in ? next.expires_in * 1000 : 3600 * 1000);
  const store = loadStore();
  store.instagramAccounts = { ...(store.instagramAccounts || {}), [conn.accountIds[0]]: conn };
  if (!store.instagram || store.activeInstagramId === conn.accountIds[0]) store.instagram = conn;
  saveStore(store);
  return conn.accessToken;
}

interface InstagramTarget {
  igUserId: string;
  token: string;
  accountName: string;
  via: string;
}

export async function resolveInstagramTarget(post: ServerPost): Promise<InstagramTarget> {
  const store = loadStore();
  const wanted = post.platformAccounts?.instagram;
  const accounts = store.instagramAccounts || {};
  const conn =
    (wanted && accounts[wanted]) ||
    (store.activeInstagramId && accounts[store.activeInstagramId]) ||
    store.instagram;
  if (conn?.accountIds?.[0]) {
    return {
      igUserId: conn.accountIds[0],
      token: await instagramTokenFor(conn),
      accountName: conn.accountNames[0] || conn.accountIds[0],
      via: 'Instagram Login',
    };
  }
  if (store.meta?.metaPages?.length) {
    const page = store.meta.metaPages.find((p) => p.instagramId && (!wanted || p.instagramId === wanted));
    if (page) {
      return {
        igUserId: page.instagramId!,
        token: page.accessToken,
        accountName: page.instagramUsername ? `@${page.instagramUsername}` : page.name,
        via: `Instagram via Page "${page.name}"`,
      };
    }
  }
  throw new Error('Instagram is not connected on this machine yet. Connect it in Platform API settings first.');
}

export async function waitInstagramContainer(containerId: string, token: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let status = '';
  while (Date.now() < deadline) {
    const info = await graphRead(
      `https://graph.instagram.com/${GRAPH_VERSION}/${containerId}?fields=status_code,error_message&access_token=${encodeURIComponent(token)}`,
    );
    status = info.status_code || '';
    if (status === 'FINISHED') return;
    if (status === 'ERROR') throw new Error(info.error_message || 'Instagram could not process this media.');
    await sleep(3000);
  }
  throw new Error(`Instagram was still processing this media after ${Math.round(timeoutMs / 1000)}s (status: ${status || 'unknown'}).`);
}

export async function publishInstagram(post: ServerPost): Promise<PlatformResult> {
  const started = Date.now();
  const target = await resolveInstagramTarget(post);
  const override = post.platformOverrides?.instagram;
  const format = override?.format || post.format;
  const caption = buildCaption(post, 'instagram');
  const refs = postMediaRefs(post);
  if (!refs.length) {
    throw new Error(
      format === 'text'
        ? 'Instagram cannot publish a text-only post in this build — attach media or remove Instagram from the post.'
        : 'This post has no media attached, so there is nothing to publish to Instagram.',
    );
  }
  const urls = await readyPublicUrls(refs);

  const media = async (params: Record<string, string>, timeoutMs: number) => {
    const created = await graphPostForm(`https://graph.instagram.com/${GRAPH_VERSION}/${target.igUserId}/media`, {
      access_token: target.token,
      ...params,
    }, 'instagram/create-container');
    if (!created.id) throw new Error('Instagram did not return a media container id.');
    await waitInstagramContainer(created.id, target.token, timeoutMs);
    return created.id as string;
  };

  const imageTimeout = 90_000;
  const videoTimeout = Number(process.env.PUBLISH_VIDEO_TIMEOUT_MS || 300_000);
  let containerId: string;

  if (format === 'carousel') {
    if (urls.length < 2) throw new Error('An Instagram carousel needs at least 2 files; this post has one.');
    if (urls.length > 10) throw new Error(`An Instagram carousel holds at most 10 files; this post has ${urls.length}.`);
    const children: string[] = [];
    for (let i = 0; i < refs.length; i++) {
      const isVideo = refs[i].type.startsWith('video/');
      children.push(
        await media(
          {
            is_carousel_item: 'true',
            ...(isVideo ? { media_type: 'VIDEO', video_url: urls[i] } : { media_type: 'IMAGE', image_url: urls[i] }),
          },
          isVideo ? videoTimeout : imageTimeout,
        ),
      );
      logPublish('carousel-child-ready', { postId: post.id, platform: 'instagram', containerId: children[children.length - 1], index: i });
    }
    containerId = await media({ media_type: 'CAROUSEL', caption, children: children.join(',') }, imageTimeout);
  } else if (format === 'video') {
    const videoRef = refs.find((r) => r.type.startsWith('video/'));
    if (!videoRef) throw new Error('This post is set to Reel but none of the attached files is a video.');
    const index = refs.indexOf(videoRef);
    containerId = await media({ media_type: 'REELS', caption, video_url: urls[index] }, videoTimeout);
  } else {
    const imageRef = refs.find((r) => !r.type.startsWith('video/'));
    if (!imageRef) throw new Error('This post is set to Feed Post but none of the attached files is an image. Switch the Instagram format to Reel or Carousel.');
    const index = refs.indexOf(imageRef);
    containerId = await media({ media_type: 'IMAGE', caption, image_url: urls[index] }, imageTimeout);
  }

  logPublish('container-finished', { postId: post.id, platform: 'instagram', containerId });
  const published = await graphPostForm(`https://graph.instagram.com/${GRAPH_VERSION}/${target.igUserId}/media_publish`, {
    creation_id: containerId,
    access_token: target.token,
  }, 'instagram/media_publish');
  if (!published.id) throw new Error('Instagram accepted the publish call but returned no media id.');

  const permalink = await readPermalink(
    `https://graph.instagram.com/${GRAPH_VERSION}/${published.id}?fields=permalink&access_token=${encodeURIComponent(target.token)}`,
  );
  return {
    status: 'success',
    attemptedAt: new Date().toISOString(),
    platformPostId: published.id,
    containerId,
    permalink,
    profileUrl: target.accountName ? `https://www.instagram.com/${target.accountName.replace(/^@/, '')}` : undefined,
    via: `${target.via} ${target.accountName}`,
    durationMs: Date.now() - started,
  };
}

export async function deleteInstagramMedia(post: ServerPost, result: PlatformResult): Promise<void> {
  if (!result.platformPostId) throw new Error('There is no Instagram media id recorded for this post, so it cannot be deleted through the API.');
  const target = await resolveInstagramTarget(post);
  if (target.via.startsWith('Instagram Login')) {
    // Meta only supports deleting media for "Instagram API with Facebook Login".
    throw new Error(
      'Instagram deleted through the API only works when the account is connected via a Facebook Page. This connection uses Instagram Login, so remove the post in the Instagram app instead.',
    );
  }
  const res = await graphDelete(
    `https://graph.instagram.com/${GRAPH_VERSION}/${target.igUserId}/media?media_id=${encodeURIComponent(result.platformPostId)}&access_token=${encodeURIComponent(target.token)}`,
  );
  if (res.success !== true) throw new Error('Instagram reported the delete request but did not confirm removal.');
}

export async function waitThreadsContainer(containerId: string, token: string, timeoutMs: number): Promise<void> {
  // The status field is not documented for every container type; if the API
  // rejects the read we let the publish call decide instead of failing early.
  const deadline = Date.now() + timeoutMs;
  let last = '';
  let supported = true;
  while (Date.now() < deadline) {
    let info: any;
    try {
      info = await graphRead(
        `https://graph.threads.net/v1.0/${containerId}?fields=status,error_message&access_token=${encodeURIComponent(token)}`,
      );
    } catch (err: any) {
      if (/nonexisting field|unsupported get request/i.test(err?.message || '')) {
        supported = false;
        logDetail('Threads container status unavailable', err);
        return;
      }
      throw err;
    }
    last = String(info.status || '').toUpperCase();
    if (last === 'FINISHED' || last === 'PUBLISHED' || !last) return;
    if (last === 'ERROR' || last === 'EXPIRED') {
      throw new Error(info.error_message || `Threads could not process this media (${last.toLowerCase()}).`);
    }
    await sleep(2500);
  }
  if (supported) {
    throw new Error(`Threads was still processing this media after ${Math.round(timeoutMs / 1000)}s (status: ${last || 'unknown'}).`);
  }
}

export async function publishThreads(post: ServerPost): Promise<PlatformResult> {
  const started = Date.now();
  const store = loadStore();
  const conn = store.threads;
  if (!conn?.accountIds?.[0]) throw new Error('Threads is not connected on this machine yet. Connect it in Platform API settings first.');
  const token = await freshAccessToken('threads');
  const userId = conn.accountIds[0];
  const override = post.platformOverrides?.threads;
  const format = override?.format || post.format;
  const text = buildCaption(post, 'threads');
  const refs = postMediaRefs(post);
  const urls = await readyPublicUrls(refs);
  const containerBase = `https://graph.threads.net/v1.0/${userId}/threads`;
  const videoTimeout = Number(process.env.PUBLISH_VIDEO_TIMEOUT_MS || 300_000);

  const createContainer = async (params: Record<string, string>, scope: string, timeoutMs: number) => {
    const created = await graphPostForm(containerBase, { access_token: token, ...params }, scope);
    if (!created.id) throw new Error('Threads did not return a container id.');
    await waitThreadsContainer(created.id, token, timeoutMs);
    return created.id as string;
  };

  let containerId: string;
  if (format === 'text') {
    if (!text.trim()) throw new Error('A Text Thread needs some text.');
    // Meta requires media_type on every container — TEXT is the text-only one.
    containerId = await createContainer({ media_type: 'TEXT', text }, 'threads/create-text', 90_000);
  } else if (format === 'carousel') {
    if (urls.length < 2) throw new Error('A Threads carousel needs at least 2 files.');
    if (refs.length > 20) throw new Error(`A Threads carousel holds at most 20 files; this post has ${refs.length}.`);
    const children: string[] = [];
    for (let i = 0; i < refs.length; i++) {
      const isVideo = refs[i].type.startsWith('video/');
      children.push(
        await createContainer(
          {
            is_carousel_item: 'true',
            media_type: isVideo ? 'VIDEO' : 'IMAGE',
            ...(isVideo ? { video_url: urls[i] } : { image_url: urls[i] }),
          },
          'threads/create-child',
          isVideo ? videoTimeout : 90_000,
        ),
      );
    }
    containerId = await createContainer({ media_type: 'CAROUSEL', children: children.join(','), text }, 'threads/create-carousel', 90_000);
  } else if (format === 'video') {
    const videoRef = refs.find((r) => r.type.startsWith('video/'));
    if (!videoRef) throw new Error('This post is set to Video Thread but no video file is attached.');
    containerId = await createContainer(
      { media_type: 'VIDEO', video_url: urls[refs.indexOf(videoRef)], text },
      'threads/create-video',
      videoTimeout,
    );
  } else {
    const imageRef = refs.find((r) => !r.type.startsWith('video/'));
    if (!imageRef) throw new Error('This post is set to Photo Thread but no image file is attached.');
    containerId = await createContainer({ media_type: 'IMAGE', image_url: urls[refs.indexOf(imageRef)], text }, 'threads/create-image', 90_000);
  }

  // A container is invisible until it is published.
  const published = await graphPostForm(`${containerBase}_publish`, { access_token: token, creation_id: containerId }, 'threads/publish');
  if (!published.id) throw new Error('Threads accepted the publish call but returned no thread id.');

  const permalink = await readPermalink(
    `https://graph.threads.net/v1.0/${published.id}?fields=permalink&access_token=${encodeURIComponent(token)}`,
    2,
  );
  const handle = (conn.accountNames[0] || '').replace(/^@/, '');
  return {
    status: 'success',
    attemptedAt: new Date().toISOString(),
    platformPostId: published.id,
    containerId,
    permalink,
    profileUrl: handle ? `https://www.threads.net/@${handle}` : undefined,
    via: `Threads ${conn.accountNames[0] || userId}`,
    durationMs: Date.now() - started,
  };
}

export async function deleteThreadsPost(result: PlatformResult): Promise<void> {
  const store = loadStore();
  const conn = store.threads;
  if (!conn?.accountIds?.[0]) throw new Error('Threads is not connected on this machine anymore.');
  if (!result.platformPostId) throw new Error('There is no Threads post id recorded for this post.');
  if (!conn.scopes?.includes('threads_delete')) {
    throw new Error('Deleting a thread needs the threads_delete permission, which this connection does not have yet. Reconnect Threads in API Connections (and enable the permission on the Meta app if asked), then retry.');
  }
  const token = await freshAccessToken('threads');
  // Threads deletes on the media node itself, not under the user id.
  await graphDelete(`https://graph.threads.net/v1.0/${encodeURIComponent(result.platformPostId)}?access_token=${encodeURIComponent(token)}`);
}

