import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import express from 'express';
import { DATA_DIR, MEDIA_DIR, DATE_FOLDER_RE, MAX_MEDIA_BYTES, MEDIA_MIME } from './config.ts';
import { logDetail } from './logger.ts';

export const router = express.Router();

// ---------- Universal media storage (date folders) ----------

// ---------- Thumbnails (sharp, cached on disk) ----------

const THUMB_DIR = path.join(DATA_DIR, 'thumbnails');
export const THUMB_WIDTH = 480;
const THUMB_CONCURRENCY = 4;
const THUMB_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

type SharpModule = typeof import('sharp')['default'];
let sharpModulePromise: Promise<SharpModule | null> | null = null;

function loadSharp(): Promise<SharpModule | null> {
  if (!sharpModulePromise) {
    sharpModulePromise = import('sharp')
      .then((mod) => mod.default)
      .catch((err) => {
        logDetail('thumbnail support unavailable (restart the backend after installing sharp)', err);
        return null;
      });
  }
  return sharpModulePromise;
}

let thumbActive = 0;
const thumbWaiters: (() => void)[] = [];

export async function withThumbSlot<T>(task: () => Promise<T>): Promise<T> {
  if (thumbActive >= THUMB_CONCURRENCY) {
    await new Promise<void>((resolve) => thumbWaiters.push(resolve));
  }
  thumbActive++;
  try {
    return await task();
  } finally {
    thumbActive--;
    thumbWaiters.shift()?.();
  }
}

export function streamFileWithRange(req: express.Request, res: express.Response, abs: string, mime: string, st: fs.Stats) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'no-cache');

  const range = req.headers.range;
  const match = typeof range === 'string' ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (match && (match[1] || match[2])) {
    const start = match[1] ? Number(match[1]) : Math.max(0, st.size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) {
      res.setHeader('Content-Range', `bytes */${st.size}`);
      return res.status(416).end();
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${st.size}`);
    res.setHeader('Content-Length', String(end - start + 1));
    return fs.createReadStream(abs, { start, end }).pipe(res);
  }

  res.setHeader('Content-Length', String(st.size));
  fs.createReadStream(abs).pipe(res);
}

export async function serveThumbnail(req: express.Request, res: express.Response, abs: string) {
  const ext = path.extname(abs).toLowerCase();
  if (!THUMB_IMAGE_EXT.has(ext)) {
    return res.status(415).json({ error: 'Thumbnails are only available for images.' });
  }

  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return res.status(404).json({ error: 'That file could not be found.' });
  }
  if (!st.isFile()) return res.status(404).json({ error: 'That file could not be found.' });

  const requested = Number(req.query.w);
  const width = Number.isFinite(requested) && requested > 0
    ? Math.min(1200, Math.max(64, Math.round(requested)))
    : THUMB_WIDTH;

  const sharp = await loadSharp();
  if (!sharp) {
    // No sharp installed yet: serve the original so the UI keeps working.
    return streamFileWithRange(req, res, abs, MEDIA_MIME[ext] || 'application/octet-stream', st);
  }

  const key = crypto.createHash('sha1').update(`${abs}|${st.mtimeMs}|${st.size}|${width}`).digest('hex');
  const cachedFile = path.join(THUMB_DIR, `${key}.webp`);

  try {
    const cached = await fs.promises.readFile(cachedFile);
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Length', String(cached.length));
    return res.end(cached);
  } catch {}

  try {
    const buf = await withThumbSlot(async () => {
      await fs.promises.mkdir(THUMB_DIR, { recursive: true });
      return sharp(abs, { animated: false, failOn: 'none' })
        .rotate()
        .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
    });
    fs.promises.writeFile(cachedFile, buf).catch((err) => logDetail('thumbnail cache write failed', err));
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Length', String(buf.length));
    res.end(buf);
  } catch (err) {
    logDetail('thumbnail generation failed', err);
    streamFileWithRange(req, res, abs, MEDIA_MIME[ext] || 'application/octet-stream', st);
  }
}

export function isThumbnailableImage(name: string): boolean {
  return THUMB_IMAGE_EXT.has(path.extname(name).toLowerCase());
}

// ---------- Browser-playable video (ffmpeg, cached remux) ----------

const execFileAsync = promisify(execFile);
const nodeRequire = createRequire(import.meta.url);
const STREAM_DIR = path.join(DATA_DIR, 'streams');
const TRANSCODE_TIMEOUT = 15 * 60 * 1000;
const PLAYABLE_VIDEO_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
// Re-encoding a huge clip on demand is too slow to be useful in the preview.
const MAX_VIDEO_REENCODE_BYTES = 2 * 1024 * 1024 * 1024;

interface MediaStreamInfo {
  codec_name?: string;
  profile?: string;
}

interface FfmpegTools {
  ffmpeg: string;
  ffprobe: string;
  source: 'bundled' | 'system';
}

let ffmpegTools: FfmpegTools | null | undefined;
const probeCache = new Map<string, MediaProbeResult | null>();

interface TranscodeJob {
  outFile: string;
  percent: number;
  done: boolean;
  error?: string;
  errorAt?: number;
}

const transcodeJobs = new Map<string, TranscodeJob>();

function bundledFfmpeg(): FfmpegTools | null {
  try {
    const ff = nodeRequire('@ffmpeg-installer/ffmpeg');
    const fp = nodeRequire('@ffprobe-installer/ffprobe');
    if (ff?.path && fp?.path) return { ffmpeg: ff.path, ffprobe: fp.path, source: 'bundled' as const };
  } catch {}
  return null;
}

export async function detectFfmpeg(): Promise<FfmpegTools | null> {
  if (ffmpegTools !== undefined) return ffmpegTools;

  const bundled = bundledFfmpeg();
  if (bundled) {
    try {
      await execFileAsync(bundled.ffmpeg, ['-version'], { timeout: 15000, windowsHide: true });
      ffmpegTools = bundled;
      return ffmpegTools;
    } catch (err) {
      logDetail('bundled ffmpeg unusable, trying system ffmpeg', err);
    }
  }

  for (const [ffmpeg, ffprobe] of [
    ['ffmpeg', 'ffprobe'],
    ['ffmpeg.exe', 'ffprobe.exe'],
  ]) {
    try {
      await execFileAsync(ffmpeg, ['-version'], { timeout: 15000, windowsHide: true });
      ffmpegTools = { ffmpeg, ffprobe, source: 'system' };
      return ffmpegTools;
    } catch {}
  }
  ffmpegTools = null;
  return null;
}

interface MediaProbeResult {
  video?: MediaStreamInfo;
  audio?: MediaStreamInfo;
  duration: number;
}

export async function probeMediaStreams(abs: string, st: fs.Stats): Promise<MediaProbeResult | null> {
  const key = `${abs}|${st.mtimeMs}|${st.size}`;
  if (probeCache.has(key)) return probeCache.get(key) ?? null;
  const tools = await detectFfmpeg();
  if (!tools) return null;
  try {
    const { stdout } = await execFileAsync(
      tools.ffprobe,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', abs],
      { timeout: 30000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    );
    const parsed = JSON.parse(stdout);
    const streams: any[] = parsed.streams || [];
    const result: MediaProbeResult = {
      video: streams.find((s) => s.codec_type === 'video'),
      audio: streams.find((s) => s.codec_type === 'audio'),
      duration: Number(parsed.format?.duration) || 0,
    };
    probeCache.set(key, result);
    return result;
  } catch (err) {
    logDetail('media probe failed', err);
    return null;
  }
}

// Chrome cannot decode HE-AAC/xHE-AAC audio, so it greys out the volume control.
// An unrecognised AAC profile is treated as unsafe and normalised to AAC-LC.
function audioNeedsRemux(audio?: MediaStreamInfo): boolean {
  if (!audio?.codec_name) return false;
  if (audio.codec_name === 'aac') return !/^lc$/i.test(audio.profile || '');
  return !['aac', 'mp3', 'opus', 'vorbis'].includes(audio.codec_name);
}

function videoNeedsRemux(video?: MediaStreamInfo): boolean {
  return Boolean(video?.codec_name) && !PLAYABLE_VIDEO_CODECS.has(video!.codec_name!);
}

function startTranscode(
  tools: FfmpegTools,
  abs: string,
  st: fs.Stats,
  job: TranscodeJob,
  fixAudio: boolean,
  fixVideo: boolean,
  duration: number,
) {
  fs.mkdirSync(STREAM_DIR, { recursive: true });
  const tmpFile = `${job.outFile}.${process.pid}.tmp.mp4`;
  const big = st.size > 200 * 1024 * 1024;
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', abs, '-map', '0:v:0', '-map', '0:a:0?', '-sn'];
  if (fixVideo) {
    // Cap the long edge so 4K clips do not take minutes to re-encode.
    const cap = big ? 1280 : 1920;
    const scale = `scale=w='if(gt(iw\\,ih)\\,min(${cap}\\,iw)\\,-2)':h='if(gt(iw\\,ih)\\,-2\\,min(${cap}\\,ih))'`;
    args.push('-c:v', 'libx264', '-preset', big ? 'ultrafast' : 'veryfast', '-crf', big ? '30' : '24', '-vf', scale, '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'copy');
  }
  if (fixAudio) args.push('-c:a', 'aac', '-profile:a', 'aac_low', '-ac', '2');
  else args.push('-c:a', 'copy');
  args.push('-max_muxing_queue_size', '4096', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', tmpFile);

  const child = spawn(tools.ffmpeg, args, { windowsHide: true });
  let stderr = '';

  const killTimer = setTimeout(() => {
    job.error = 'Conversion timed out.';
    job.errorAt = Date.now();
    child.kill('SIGKILL');
  }, TRANSCODE_TIMEOUT);

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    if (!duration) return;
    for (const line of chunk.split('\n')) {
      // ffmpeg prints both out_time_us and out_time_ms; both carry microseconds.
      const match = /^out_time_(?:us|ms|millis)=(\d+)$/.exec(line.trim());
      if (!match) continue;
      const seconds = Number(match[1]) / 1e6;
      // The final +faststart pass rewrites the file, so hold back the last few percent.
      job.percent = Math.max(job.percent, Math.min(95, (seconds / duration) * 100));
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-800);
  });
  child.on('error', (err) => {
    clearTimeout(killTimer);
    job.error = err.message;
    job.errorAt = Date.now();
    job.done = true;
  });
  child.on('close', (code) => {
    clearTimeout(killTimer);
    if (code === 0) {
      fs.promises
        .rename(tmpFile, job.outFile)
        .then(() => {
          job.done = true;
          job.percent = 100;
        })
        .catch((err) => {
          job.error = err.message;
          job.errorAt = Date.now();
          job.done = true;
        });
      return;
    }
    try {
      fs.unlinkSync(tmpFile);
    } catch {}
    job.error = stderr.trim().split('\n').slice(-1)[0] || `ffmpeg exited with code ${code}`;
    job.errorAt = Date.now();
    job.done = true;
    logDetail('playable copy failed', job.error);
  });
}

type PlayableState =
  | { state: 'ready'; percent: number; file: string }
  | { state: 'converting'; percent: number }
  | { state: 'failed'; percent: number; error: string };

// Conversion runs in the background: the HTTP request never waits for ffmpeg,
// which would time out through the dev proxy and the tunnel.
function getPlayableState(
  tools: FfmpegTools,
  abs: string,
  st: fs.Stats,
  fixAudio: boolean,
  fixVideo: boolean,
  duration: number,
): PlayableState {
  const key = crypto
    .createHash('sha1')
    .update(`v3|${abs}|${st.mtimeMs}|${st.size}|${fixAudio ? 'a' : ''}${fixVideo ? 'v' : ''}`)
    .digest('hex');
  const outFile = path.join(STREAM_DIR, `${key}.mp4`);
  if (fs.existsSync(outFile)) return { state: 'ready', percent: 100, file: outFile };

  let job = transcodeJobs.get(outFile);
  if (job?.error && job.errorAt && Date.now() - job.errorAt > 30000) {
    transcodeJobs.delete(outFile);
    job = undefined;
  }
  if (!job) {
    job = { outFile, percent: 0, done: false };
    transcodeJobs.set(outFile, job);
    startTranscode(tools, abs, st, job, fixAudio, fixVideo, duration);
  }

  if (job.error) return { state: 'failed', percent: Math.round(job.percent), error: job.error };
  if (job.done && fs.existsSync(outFile)) return { state: 'ready', percent: 100, file: outFile };
  return { state: 'converting', percent: Math.round(job.percent) };
}

interface PlayableResolution {
  st: fs.Stats;
  needsConversion: boolean;
  playable: PlayableState | null;
  hasAudio: boolean;
}

// Returns null when the response (404) has already been sent.
export async function resolvePlayable(req: express.Request, res: express.Response, abs: string): Promise<PlayableResolution | null> {
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    res.status(404).json({ error: 'That file could not be found.' });
    return null;
  }

  const [info, tools] = await Promise.all([probeMediaStreams(abs, st), detectFfmpeg()]);
  if (!info || !tools) return { st, needsConversion: false, playable: null, hasAudio: Boolean(info?.audio) };

  // ?force=1 normalises audio even when the probe looked fine (browser refused to decode it).
  const force = req.query.force === '1' || req.query.force === 'true';
  const fixAudio = force || audioNeedsRemux(info.audio);
  const fixVideo = videoNeedsRemux(info.video) && st.size <= MAX_VIDEO_REENCODE_BYTES;
  if (!fixAudio && !fixVideo) return { st, needsConversion: false, playable: null, hasAudio: Boolean(info.audio) };

  return { st, needsConversion: true, playable: getPlayableState(tools, abs, st, fixAudio, fixVideo, info.duration), hasAudio: Boolean(info.audio) };
}

export async function servePlayable(req: express.Request, res: express.Response, abs: string, mime: string) {
  const resolved = await resolvePlayable(req, res, abs);
  if (!resolved) return;
  if (!resolved.needsConversion) return streamFileWithRange(req, res, abs, mime, resolved.st);

  const playable = resolved.playable!;
  if (playable.state === 'converting') {
    return res.status(202).json({ status: 'converting', percent: playable.percent });
  }
  if (playable.state === 'failed') {
    return streamFileWithRange(req, res, abs, mime, resolved.st);
  }
  return streamFileWithRange(req, res, playable.file, 'video/mp4', fs.statSync(playable.file));
}

export async function sendPlayableStatus(req: express.Request, res: express.Response, abs: string) {
  const resolved = await resolvePlayable(req, res, abs);
  if (!resolved) return;
  if (!resolved.needsConversion) return res.json({ status: 'original', hasAudio: resolved.hasAudio });

  const playable = resolved.playable!;
  if (playable.state === 'converting') return res.json({ status: 'converting', percent: playable.percent, hasAudio: resolved.hasAudio });
  if (playable.state === 'failed') return res.json({ status: 'failed', percent: playable.percent, error: playable.error, hasAudio: resolved.hasAudio });
  return res.json({ status: 'ready', percent: 100, hasAudio: resolved.hasAudio });
}

// Server-side video poster so unsupported codecs (HEVC) still get a thumbnail
// and the grid never has to download the clip itself.
export async function serveVideoThumbnail(req: express.Request, res: express.Response, abs: string) {
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return res.status(404).json({ error: 'That file could not be found.' });
  }

  const tools = await detectFfmpeg();
  if (!tools) return res.status(501).json({ error: 'ffmpeg is not available for video thumbnails.' });

  const requestedWidth = Number(req.query.w);
  const width = Number.isFinite(requestedWidth) && requestedWidth > 0
    ? Math.min(1280, Math.max(64, Math.round(requestedWidth)))
    : THUMB_WIDTH;
  const requestedTime = Number(req.query.t);
  const seek = Number.isFinite(requestedTime) && requestedTime >= 0 ? Math.min(requestedTime, 60) : 1;

  const key = crypto
    .createHash('sha1')
    .update(`vt|${abs}|${st.mtimeMs}|${st.size}|${width}|${seek}`)
    .digest('hex');
  const cachedFile = path.join(THUMB_DIR, `${key}.jpg`);

  const sendJpeg = async (buf: Buffer) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Length', String(buf.length));
    res.end(buf);
  };

  try {
    sendJpeg(await fs.promises.readFile(cachedFile));
    return;
  } catch {}

  try {
    await fs.promises.mkdir(THUMB_DIR, { recursive: true });
    const tmpFile = `${cachedFile}.${process.pid}.tmp.jpg`;
    await withThumbSlot(() =>
      execFileAsync(
        tools.ffmpeg,
        [
          '-nostdin', '-loglevel', 'error', '-y',
          '-ss', String(seek),
          '-i', abs,
          '-frames:v', '1',
          '-vf', `scale=w=min(${width}\\,iw):h=-2`,
          '-q:v', '4',
          tmpFile,
        ],
        { timeout: 90000, windowsHide: true },
      ),
    );
    await fs.promises.rename(tmpFile, cachedFile);
    sendJpeg(await fs.promises.readFile(cachedFile));
  } catch (err) {
    logDetail('video thumbnail failed', err);
    if (!res.headersSent) res.status(502).json({ error: 'That video could not be thumbnailed.' });
  }
}

export function safeFolder(date: unknown): string | null {
  return typeof date === 'string' && DATE_FOLDER_RE.test(date) ? date : null;
}

export function safeFileName(name: unknown): string | null {
  if (typeof name !== 'string' || !name.length || name.length > 180) return null;
  const cleaned = name.replace(/[^A-Za-z0-9._ -]/g, '_').replace(/^\.+/, '');
  return cleaned.length ? cleaned : null;
}

export function resolveInMediaDir(date: string, name: string): string | null {
  const abs = path.resolve(MEDIA_DIR, date, name);
  return abs.startsWith(path.resolve(MEDIA_DIR) + path.sep) ? abs : null;
}

export function listDateFolders(): { date: string; files: number; bytes: number }[] {
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(MEDIA_DIR);
  } catch {
    return [];
  }
  const out: { date: string; files: number; bytes: number }[] = [];
  for (const entry of entries) {
    if (!safeFolder(entry)) continue;
    const dir = path.join(MEDIA_DIR, entry);
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    let files = 0;
    let bytes = 0;
    for (const name of fs.readdirSync(dir)) {
      try {
        const st = fs.statSync(path.join(dir, name));
        if (st.isFile()) {
          files++;
          bytes += st.size;
        }
      } catch {}
    }
    out.push({ date: entry, files, bytes });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

router.get('/api/storage/info', async (_req, res) => {
  const dates = listDateFolders();
  let diskFreeBytes: number | null = null;
  let diskTotalBytes: number | null = null;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const stats = await fs.promises.statfs(DATA_DIR);
    diskTotalBytes = stats.blocks * stats.bsize;
    diskFreeBytes = stats.bavail * stats.bsize;
  } catch {
    // statfs unavailable (old Node, odd platform): the UI falls back to
    // showing stored bytes without a free-space claim.
  }
  res.json({
    dataDir: DATA_DIR,
    mediaDir: MEDIA_DIR,
    exists: fs.existsSync(MEDIA_DIR),
    dateFolders: dates.length,
    totalFiles: dates.reduce((s, d) => s + d.files, 0),
    totalBytes: dates.reduce((s, d) => s + d.bytes, 0),
    maxFileBytes: MAX_MEDIA_BYTES,
    diskFreeBytes,
    diskTotalBytes,
  });
});

router.get('/api/storage/media/dates', (_req, res) => {
  res.json(listDateFolders());
});

router.get('/api/storage/media', (req, res) => {
  const date = safeFolder(req.query.date);
  if (!date) return res.status(400).json({ error: 'Choose a valid date in YYYY-MM-DD format.' });
  const dir = path.join(MEDIA_DIR, date);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return res.json([]);
  }
  const items = [];
  for (const name of names) {
    const abs = resolveInMediaDir(date, name);
    if (!abs) continue;
    let st: fs.Stats;
    try {
      st = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    const mime = MEDIA_MIME[ext] || 'application/octet-stream';
    const version = Math.round(st.mtimeMs);
    items.push({
      date,
      name,
      size: st.size,
      type: mime,
      modifiedAt: st.mtime.toISOString(),
      url: `/api/storage/media/file?date=${date}&name=${encodeURIComponent(name)}`,
      playUrl: mime.startsWith('video/')
        ? `/api/storage/stream?date=${date}&name=${encodeURIComponent(name)}`
        : undefined,
      thumbUrl: mime.startsWith('video/')
        ? `/api/storage/video-thumbnail?date=${date}&name=${encodeURIComponent(name)}&w=${THUMB_WIDTH}&v=${version}`
        : isThumbnailableImage(name)
          ? `/api/storage/thumbnail?date=${date}&name=${encodeURIComponent(name)}&w=${THUMB_WIDTH}&v=${version}`
          : undefined,
    });
  }
  res.json(items);
});

router.get('/api/storage/thumbnail', (req, res) => {
  const date = safeFolder(req.query.date);
  const name = safeFileName(req.query.name);
  const abs = date && name && resolveInMediaDir(date, name);
  if (!abs) return res.status(400).json({ error: 'That file name or date is not valid.' });
  void serveThumbnail(req, res, abs);
});

router.get('/api/storage/media/file', (req, res) => {
  const date = safeFolder(req.query.date);
  const name = safeFileName(req.query.name);
  const abs = date && name && resolveInMediaDir(date, name);
  if (!abs) return res.status(400).json({ error: 'That file name or date is not valid.' });
  let st: fs.Stats;
  try {
    st = fs.statSync(abs);
  } catch {
    return res.status(404).json({ error: 'That file could not be found.' });
  }
  if (!st.isFile()) return res.status(404).json({ error: 'That file could not be found.' });
  streamFileWithRange(
    req,
    res,
    abs,
    MEDIA_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
    st,
  );
});

router.get('/api/storage/video-thumbnail', (req, res) => {
  const date = safeFolder(req.query.date);
  const name = safeFileName(req.query.name);
  const abs = date && name && resolveInMediaDir(date, name);
  if (!abs) return res.status(400).json({ error: 'That file name or date is not valid.' });
  void serveVideoThumbnail(req, res, abs);
});

router.get('/api/storage/stream/status', (req, res) => {
  const date = safeFolder(req.query.date);
  const name = safeFileName(req.query.name);
  const abs = date && name && resolveInMediaDir(date, name);
  if (!abs) return res.status(400).json({ error: 'That file name or date is not valid.' });
  void sendPlayableStatus(req, res, abs);
});

router.get('/api/storage/stream', (req, res) => {
  const date = safeFolder(req.query.date);
  const name = safeFileName(req.query.name);
  const abs = date && name && resolveInMediaDir(date, name);
  if (!abs) return res.status(400).json({ error: 'That file name or date is not valid.' });
  const mime = MEDIA_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  if (!mime.startsWith('video/')) return res.status(404).json({ error: 'That file is not a video.' });
  void servePlayable(req, res, abs, mime);
});

router.post(
  '/api/storage/media',
  // Browsers send an empty Blob without a Content-Type, and body-parser then
  // skips the body entirely — accept any (or missing) type and read the bytes.
  express.raw({ type: () => true, limit: `${MAX_MEDIA_BYTES}b` }),
  (req, res) => {
    const date = safeFolder(req.query.date);
    if (!date) return res.status(400).json({ error: 'Choose a valid date in YYYY-MM-DD format.' });
    let name = safeFileName(req.query.name);
    if (!name) name = `upload-${Date.now()}`;
    const ext = path.extname(name).toLowerCase();
    if (!MEDIA_MIME[ext]) {
      return res.status(400).json({ error: 'That file type is not supported. Choose an image or video.' });
    }
    const buf = req.body as Buffer;
    if (!buf?.length) return res.status(400).json({ error: 'No file was included in the upload.' });
    if (buf.length > MAX_MEDIA_BYTES) return res.status(413).json({ error: 'That file is too large. Choose one under 1 GB.' });

    const dir = path.join(MEDIA_DIR, date);
    fs.mkdirSync(dir, { recursive: true });
    let finalName = name;
    for (let i = 1; fs.existsSync(path.join(dir, finalName)); i++) {
      finalName = safeFileName(`${path.parse(name).name}-${i}${ext}`) || `upload-${Date.now()}-${i}${ext}`;
    }
    fs.writeFileSync(path.join(dir, finalName), buf);
    res.status(201).json({
      date,
      name: finalName,
      size: buf.length,
      type: MEDIA_MIME[ext],
      modifiedAt: new Date().toISOString(),
      url: `/api/storage/media/file?date=${date}&name=${encodeURIComponent(finalName)}`,
    });
  },
);

router.delete('/api/storage/media', (req, res) => {
  const date = safeFolder(req.query.date);
  const name = safeFileName(req.query.name);
  const abs = date && name && resolveInMediaDir(date, name);
  if (!abs) return res.status(400).json({ error: 'That file name or date is not valid.' });
  try {
    fs.unlinkSync(abs);
    res.json({ deleted: `${date}/${name}` });
  } catch (err: any) {
    logDetail('media delete failed', err);
    res.status(500).json({ error: 'We could not delete that file. Please try again.' });
  }
});

