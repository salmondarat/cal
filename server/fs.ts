import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import express from 'express';
import { DATA_DIR, MEDIA_DIR, MEDIA_MIME } from './config.ts';
import { logDetail } from './logger.ts';
import {
  streamFileWithRange, serveThumbnail, isThumbnailableImage,
  serveVideoThumbnail, servePlayable, sendPlayableStatus,
} from './media.ts';
import { resolveInRoot } from './library.ts';
import type { LibraryRoot } from './library.ts';
import { isLocalRequest } from './request.ts';
import { expandUserPath, normalizePath, isPathInside, isInsideRoot } from './paths.ts';
import type { BrowseRoot } from './paths.ts';

const execFileAsync = promisify(execFile);

export const router = express.Router();

// ---------- Server-side folder browsing (browse roots + GET /api/fs/dirs) ----------

interface FolderEntry {
  name: string;
  path: string;
}

interface ServerFolderListing {
  path: string;
  name: string;
  parent: string | null;
  isRoot: boolean;
  limit: number;
  places: BrowseRoot[];
  entries: FolderEntry[];
  truncated: boolean;
}

const FS_LIST_LIMIT = () => Math.max(1, Number(process.env.FS_LIST_LIMIT || 1000));

function browseError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

function existingDirectory(candidate: string): string | null {
  try {
    return fs.statSync(candidate).isDirectory() ? candidate : null;
  } catch {
    return null;
  }
}

function childDirectories(dir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const children: string[] = [];
  for (const name of names) {
    const child = existingDirectory(path.join(dir, name));
    if (child) children.push(child);
  }
  return children;
}

// Read at call time so a test can flip MEDIA_BROWSE_ROOTS between requests.
// Filesystem artifacts that are never worth offering as a browsable place:
// the Windows leftovers an NTFS or FUSE mount exposes.
const VOLUME_ARTIFACTS = new Set(['$recycle.bin', 'system volume information', 'lost+found']);

// A volume is a mount point, not merely a directory. On a desktop a USB disk
// mounts at /run/media/<user>/<label>; on a NAS or a Windows partition the
// mount sits at /run/media/<label> with ordinary folders beside it that are
// not volumes at all. /proc/mounts is what tells the two apart.
function linuxMountPoints(): string[] {
  try {
    const mounts = fs.readFileSync('/proc/mounts', 'utf8');
    const points: string[] = [];
    for (const line of mounts.split('\n')) {
      const fields = line.trim().split(/\s+/);
      const mountPoint = fields[1];
      if (!mountPoint) continue;
      const decoded = mountPoint.replace(/\\040/g, ' ');
      // A child segment is required: systemd mounts a tmpfs on /run/media on
      // some systems, and the media roots themselves are not volumes.
      if (!/^\/(media|mnt|run\/media)\/.+/.test(decoded)) continue;
      points.push(decoded);
    }
    return points;
  } catch {
    return [];
  }
}

export function browseRoots(): BrowseRoot[] {
  const configured = process.env.MEDIA_BROWSE_ROOTS;
  if (configured && configured.trim()) {
    const roots: BrowseRoot[] = [];
    const seen = new Set<string>();
    for (const segment of configured.split(path.delimiter)) {
      if (!segment.trim()) continue;
      const resolved = expandUserPath(segment);
      if (seen.has(resolved) || !existingDirectory(resolved)) continue;
      seen.add(resolved);
      roots.push({ name: path.basename(resolved) || resolved, path: resolved, kind: 'custom' });
    }
    return roots;
  }

  const roots: BrowseRoot[] = [{ name: 'Home', path: os.homedir(), kind: 'home' }];
  const seen = new Set<string>([roots[0].path]);
  const addVolume = (volumePath: string) => {
    if (seen.has(volumePath) || !existingDirectory(volumePath)) return;
    const name = path.basename(volumePath) || volumePath;
    // Skip filesystem artifacts: hidden directories and the Windows
    // leftovers an NTFS/FUSE mount exposes. They are not places a user
    // means to browse, and they would otherwise fill the Places list.
    if (name.startsWith('.') || VOLUME_ARTIFACTS.has(name.toLowerCase())) return;
    seen.add(volumePath);
    roots.push({ name, path: volumePath, kind: 'volume' });
  };

  if (process.platform === 'win32') {
    for (let code = 'A'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code++) {
      const letter = String.fromCharCode(code);
      const drive = `${letter}:\\`;
      if (existingDirectory(drive)) roots.push({ name: `${letter}:`, path: drive, kind: 'volume' });
    }
  } else if (process.platform === 'darwin') {
    for (const volume of childDirectories('/Volumes')) addVolume(volume);
  } else {
    const mounts = linuxMountPoints();
    if (mounts.length > 0) {
      for (const mount of mounts) addVolume(mount);
    } else {
      // /proc/mounts is unavailable (some containers hide it). Fall back to
      // the immediate children of the usual media roots — one level only, so
      // the list stays short.
      for (const base of ['/media', '/mnt', '/run/media']) {
        for (const volume of childDirectories(base)) addVolume(volume);
      }
    }
  }
  return roots;
}

// Cheap text containment check: works for paths that do not exist yet.
// Realpath containment: closes symlink escapes out of the browse roots.
export function listFolderListing(target: string): ServerFolderListing {
  const roots = browseRoots();
  if (roots.length === 0) {
    throw browseError(500, 'No folders are available to browse on this computer.');
  }
  const abs = expandUserPath(target);

  // A NUL byte is not a path: reject it before touching the filesystem, the
  // same way resolveInRoot does, rather than letting statSync throw an
  // invalid-argument error that would surface as a confusing 404.
  if (abs.includes('\0')) {
    throw browseError(400, 'That path points to a file, not a folder.');
  }

  if (!isPathInside(abs, roots)) {
    throw browseError(403, 'That folder is outside the folders this app is allowed to browse.');
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch (err: any) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      throw browseError(403, 'That folder cannot be read. Check its permissions.');
    }
    throw browseError(404, 'That folder could not be found. Check the path and try again.');
  }
  if (!stat.isDirectory()) {
    throw browseError(400, 'That path points to a file, not a folder.');
  }
  if (!isInsideRoot(abs, roots)) {
    throw browseError(403, 'That folder is outside the folders this app is allowed to browse.');
  }

  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(abs, { withFileTypes: true });
  } catch (err: any) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      throw browseError(403, 'That folder cannot be read. Check its permissions.');
    }
    throw browseError(404, 'That folder could not be found. Check the path and try again.');
  }

  const limit = FS_LIST_LIMIT();
  // Only symlinks need resolving; a plain directory's Dirent already says so,
  // and a stat per entry would put thousands of blocking syscalls on the
  // request thread.
  const candidates = dirents
    .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.'))
    .map((entry) => ({ name: entry.name, symlink: entry.isSymbolicLink() }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  // Skip a child that points back at this folder (`ln -s . loop`): following
  // it would walk the tree forever.
  let selfReal: string;
  try {
    selfReal = fs.realpathSync(abs);
  } catch {
    selfReal = abs;
  }
  const entries: FolderEntry[] = [];
  let truncated = false;
  for (const candidate of candidates) {
    if (entries.length >= limit) {
      truncated = true;
      break;
    }
    const child = path.join(abs, candidate.name);
    if (candidate.symlink) {
      try {
        const real = fs.realpathSync(child);
        // The self-loop, a broken link, a link to a file, and a link that
        // leaves the browse roots are all skipped: offering a folder the user
        // cannot open is worse than not offering it.
        if (real === selfReal) continue;
        if (!fs.statSync(child).isDirectory()) continue;
        if (!isInsideRoot(child, roots)) continue;
      } catch {
        continue;
      }
    }
    entries.push({ name: candidate.name, path: child });
  }

  const parentDir = path.dirname(abs);
  const hasParent = isPathInside(parentDir, roots);
  return {
    path: abs,
    name: path.basename(abs) || abs,
    parent: hasParent ? parentDir : null,
    isRoot: !hasParent,
    limit,
    places: roots,
    entries,
    truncated,
  };
}

// Read env at call time so a test can flip a flag between requests.
export function browseEnabled(): boolean {
  const raw = String(process.env.MEDIA_BROWSE ?? '').trim().toLowerCase();
  if (raw === '') return true; // unset means on
  return !['0', 'off', 'false', 'no'].includes(raw);
}
export function browseRemoteAllowed(): boolean { return process.env.MEDIA_BROWSE_REMOTE === '1'; }

export function browseGuard(req: express.Request): string | null {
  if (!browseEnabled()) return 'Folder browsing is turned off on this computer. Paste the folder path instead.';
  if (!browseRemoteAllowed() && !isLocalRequest(req)) {
    return 'Folder browsing from other devices isn\'t turned on for this computer. Ask whoever runs Relate Social there to allow access from other devices, or paste the folder path instead.';
  }
  return null;
}

router.get('/api/fs/dirs', (req, res) => {
  const blocked = browseGuard(req);
  if (blocked) return res.status(403).json({ error: blocked });
  try {
    const raw = typeof req.query.path === 'string' ? req.query.path : '';
    const roots = browseRoots();
    if (roots.length === 0) {
      throw Object.assign(new Error('No folders are available to browse on this computer.'), { statusCode: 500 });
    }
    res.json(listFolderListing(raw.trim() ? raw : roots[0].path));
  } catch (err: any) {
    const status = Number(err?.statusCode) || 500;
    const message = err?.statusCode ? err.message : 'That folder could not be found. Check the path and try again.';
    res.status(status).json({ error: message });
  }
});

// Capability probe for the native folder dialog. Reports server-side capability
// only — whether the client may use it is decided in the browser, because a
// dialog opened by a phone would appear on the server's screen.
interface PickerCapability { platform: string; available: boolean; backend: string | null; detail: string | null }

function hasCommand(cmd: string): boolean {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const names = process.platform === 'win32' ? [`${cmd}.exe`, `${cmd}.cmd`, cmd] : [cmd];
  return dirs.some((dir) => names.some((n) => {
    try { return fs.statSync(path.join(dir, n)).isFile(); } catch { return false; }
  }));
}

function hasDisplay(): boolean {
  return Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}

let cachedCapability: { key: string; value: PickerCapability } | null = null;

// python3 on PATH is not enough: without PyGObject (or with a GTK too old for
// Gtk.FileDialog) the gtk4 backend would advertise itself and open nothing.
// The result is cached so the probe spawns python at most once per process —
// a missing PyGObject will not appear while the server runs, so a negative
// answer sticks until `?refresh=1` forces a re-check.
const GTK4_IMPORT_CHECK = 'import gi; gi.require_version("Gtk", "4.0"); from gi.repository import Gtk; Gtk.FileDialog';
let cachedGtk4Import: boolean | null = null;

function gtk4Importable(force = false): boolean {
  if (cachedGtk4Import !== null && !force) return cachedGtk4Import;
  let ok = false;
  if (hasCommand('python3')) {
    try {
      execFileSync('python3', ['-c', GTK4_IMPORT_CHECK], { timeout: 5000 });
      ok = true;
    } catch (err: any) {
      // execFileSync failures report status/signal/error, not a numeric exit
      // code: logging code/killed rendered `code=none killed=false` for every
      // one. status falls back to code so ENOENT-style failures still show.
      logDetail(
        'gtk4 import check failed',
        `status=${err?.status ?? err?.code ?? 'none'} signal=${err?.signal ?? 'none'} error=${err?.error?.message ?? 'none'} stderr=${String(err?.stderr ?? '').trim() || 'none'}`,
      );
    }
  }
  cachedGtk4Import = ok;
  return ok;
}

// The desktop portal is only usable when gdbus exists AND the session bus
// actually answers. Reporting it unconditionally would offer a button that
// cannot open on a headless or containerised machine — the exact "no native
// folder picker is available" failure this feature exists to remove.
let cachedPortal: boolean | null = null;

function portalAvailable(force = false): boolean {
  if (!force && cachedPortal !== null) return cachedPortal;
  if (!hasCommand('gdbus')) {
    cachedPortal = false;
    return false;
  }
  try {
    execFileSync(
      'gdbus',
      [
        'introspect',
        '--session',
        '--dest',
        'org.freedesktop.portal.Desktop',
        '--object-path',
        '/org/freedesktop/portal/desktop',
      ],
      { timeout: 5000, stdio: ['ignore', 'ignore', 'ignore'] },
    );
    cachedPortal = true;
  } catch (err: any) {
    logDetail(
      'portal introspect failed',
      `status=${err?.status ?? err?.code ?? 'none'} signal=${err?.signal ?? 'none'} message=${err?.message ?? 'none'}`,
    );
    cachedPortal = false;
  }
  return cachedPortal;
}

// The backend ids the chain knows how to build.
const PICKER_BACKEND_IDS = new Set([
  'zenity',
  'kdialog',
  'gtk4',
  'portal',
  'powershell',
  'pwsh',
  'osascript',
]);

// Whether the chain would actually build a backend id on this platform. The
// probe must agree with the chain: a pinned id the chain cannot build would
// offer a button that can only ever fail.
function chainBuildsBackend(id: string): boolean {
  if (id === 'powershell' || id === 'pwsh') return process.platform === 'win32';
  if (id === 'osascript') return process.platform === 'darwin';
  return true; // zenity, kdialog, gtk4 and portal are built on every platform
}

// MEDIA_PICKER_BACKEND pins one backend id (lowercased so `Zenity` and `zenity`
// behave identically); `none` = no native dialog; `auto` (the default) probes
// the platform chain below.
function resolvePickerBackend(force = false): string | null {
  const forced = String(process.env.MEDIA_PICKER_BACKEND || 'auto').trim().toLowerCase();
  if (forced === 'none') return null;
  if (forced !== 'auto') {
    if (!PICKER_BACKEND_IDS.has(forced)) return null;
    return chainBuildsBackend(forced) ? forced : null;
  }
  if (process.platform === 'win32') {
    if (hasCommand('powershell')) return 'powershell';
    if (hasCommand('pwsh')) return 'pwsh';
    return null;
  }
  if (process.platform === 'darwin') return hasCommand('osascript') ? 'osascript' : null;
  if (hasDisplay()) {
    if (hasCommand('zenity')) return 'zenity';
    if (hasCommand('kdialog')) return 'kdialog';
    if (gtk4Importable(force)) return 'gtk4';
  }
  return portalAvailable(force) ? 'portal' : null;
}

export function probeFolderPicker(force = false): PickerCapability {
  const platform = process.platform;
  const enabled = browseEnabled();
  // Key covers every env input the value depends on (platform, the pinned
  // MEDIA_PICKER_BACKEND id, MEDIA_BROWSE), so a flag flipped inside this
  // process is picked up on the next request; `force` bypasses the cache for
  // inputs the key cannot see, such as PATH, the display or the GTK4 import
  // check above.
  const forced = String(process.env.MEDIA_PICKER_BACKEND || 'auto').trim().toLowerCase();
  const key = `${platform}|${forced}|${enabled}`;
  if (!force && cachedCapability && cachedCapability.key === key) return cachedCapability.value;

  let value: PickerCapability;
  if (!enabled) {
    value = {
      platform,
      available: false,
      backend: null,
      detail: 'Folder browsing is turned off on this computer. Paste the folder path instead.',
    };
  } else {
    const backend = resolvePickerBackend(force);
    value = {
      platform,
      available: Boolean(backend),
      backend,
      detail: backend ? null : 'No zenity, kdialog, GTK4 or desktop portal backend was found.',
    };
  }
  cachedCapability = { key, value };
  return value;
}

// Not gated by browseGuard: the probe exposes no filesystem data, and an
// unavailable capability must read as 200 { available: false }, not a 403.
router.get('/api/fs/folder-picker', (req, res) => {
  res.json(probeFolderPicker(req.query.refresh === '1'));
});


// ---------- Native folder picker (Windows / macOS / Linux) ----------

type PickerResult = { canceled: true } | { canceled: false; path: string };
interface PickerBackend {
  id: string;
  run(): Promise<PickerResult>;
  // Per-backend cancellation detection; a backend without it is never treated
  // as cancelled by an error (its cancel signal is empty stdout, not an error).
  isCancellation?: (err: any) => boolean;
}

const PICKER_TIMEOUT = 5 * 60 * 1000;

const WINDOWS_FOLDER_DIALOG_SCRIPT = [
  'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
  '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
  "$dialog.Description = 'Select a media folder'",
  '$dialog.ShowNewFolderButton = $false',
  'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }',
].join('; ');

// Cancellation is per backend: zenity/kdialog exit code 1, osascript -128.
// PowerShell signals a cancel with empty stdout (handled on the success path),
// so it gets no predicate.
const exitCodeOne = (err: any) => err?.code === 1;
const osascriptCanceled = (err: any) => /cancel|-128/i.test(`${err?.stderr || ''} ${err?.message || ''}`);

function commandBackend(id: string, cmd: string, args: string[], isCancellation?: (err: any) => boolean): PickerBackend {
  return {
    id,
    isCancellation,
    run: async () => {
      const { stdout } = await execFileAsync(cmd, args, { timeout: PICKER_TIMEOUT, windowsHide: true });
      const chosen = stdout.trim();
      return chosen ? { canceled: false, path: chosen } : { canceled: true };
    },
  };
}

// The gtk4 backend drives a GTK4 FileDialog from an inline Python script: it
// prints the chosen absolute path, or the sentinel `__CANCELED__` when the
// dialog is dismissed (exit code 0 either way). It needs no isCancellation
// predicate — a python failure (no PyGObject, GTK too old, script error) exits
// non-zero and must fall through to the next backend, never read as a cancel.
const GTK4_SCRIPT = [
  'import sys',
  'import gi',
  'gi.require_version("Gtk", "4.0")',
  'from gi.repository import GLib, Gtk',
  'app = Gtk.Application(application_id="app.cal.folderpicker")',
  'def on_activate(application):',
  // hold() keeps the GtkApplication alive while the dialog is open: with no
  // window of its own, GApplication would drop its use count to zero and exit
  // as soon as activate returns, killing the portal request mid-flight.
  '    application.hold()',
  '    dialog = Gtk.FileDialog(title="Select a media folder")',
  '    def on_done(source, result):',
  '        try:',
  '            folder = source.select_folder_finish(result)',
  '            print(folder.get_path(), flush=True)',
  '        except GLib.Error:',
  '            print("__CANCELED__", flush=True)',
  // finally: quit even when a non-GLib.Error escapes select_folder_finish —
  // otherwise the held application lives until the 5-minute timeout, which
  // the chain would classify as a cancel rather than a backend failure.
  '        finally:',
  '            application.quit()',
  '    dialog.select_folder(None, None, on_done)',
  'app.connect("activate", on_activate)',
  'app.run([])',
].join('\n');

function gtk4PickerBackend(): PickerBackend {
  return {
    id: 'gtk4',
    run: async () => {
      const { stdout } = await execFileAsync('python3', ['-c', GTK4_SCRIPT], { timeout: PICKER_TIMEOUT });
      const chosen = stdout.trim();
      if (!chosen || chosen === '__CANCELED__') return { canceled: true };
      return { canceled: false, path: chosen };
    },
  };
}
const PORTAL_TIMEOUT = 5 * 60 * 1000;

// The portal backend asks xdg-desktop-portal (through gdbus) to open its
// native folder chooser, then waits for the Request.Response signal. Two
// facts from spiking gdbus on this machine:
//   - gdbus monitor filters object paths EXACTLY, but the portal answers on
//     the request sub-path (.../request/<sender>/<token>), never on
//     /org/freedesktop/portal/desktop itself — so the monitor runs without
//     --object-path (sender filter only).
//   - xdg-desktop-portal is one bus name serving every app, so its bus also
//     carries other apps' portal responses: the response line is anchored to
//     the request handle OpenFile returned, never matched globally.
function portalPickerBackend(): PickerBackend {
  return {
    id: 'portal',
    run: async () => {
      const token = `cal${Date.now().toString(36)}`;
      const monitor = spawn('gdbus', [
        'monitor', '--session', '--dest', 'org.freedesktop.portal.Desktop',
      ], { stdio: ['ignore', 'pipe', 'ignore'] });
      // spawn() reports a missing gdbus through this event; with no listener
      // Node turns it into an uncaught exception and kills the server. The
      // execFile below fails with ENOENT too, and the chain logs that branch.
      monitor.on('error', (err) => {
        logDetail('folder picker portal monitor failed', `message=${err?.message ?? 'none'}`);
      });
      let out = '';
      monitor.stdout.on('data', (chunk) => { out += String(chunk); });

      try {
        const { stdout } = await execFileAsync('gdbus', [
          'call', '--session', '--dest', 'org.freedesktop.portal.Desktop',
          '--object-path', '/org/freedesktop/portal/desktop',
          '--method', 'org.freedesktop.portal.FileChooser.OpenFile',
          '', 'Select a media folder',
          `{'handle_token': <'${token}'>, 'directory': <true>, 'multiple': <false>}`,
        ], { timeout: PORTAL_TIMEOUT });

        const requestPath = (stdout.match(/'([^']*\/request\/[^']*)'/) || [])[1];
        if (!requestPath) {
          throw Object.assign(new Error('portal did not return a request handle'), { code: 'ENOENT' });
        }

        // gdbus prints one line per signal: `<path>: <iface>.<member> <args>`,
        // and g_variant_print never wraps lines, so a prefix match is exact.
        const marker = `${requestPath}: org.freedesktop.portal.Request.Response (uint32 `;
        const deadline = Date.now() + PORTAL_TIMEOUT;
        let answered = false;
        while (Date.now() < deadline) {
          const line = out.split('\n').find((l) => l.startsWith(marker));
          if (line) {
            answered = true;
            const code = Number(line.match(/uint32 (\d+)/)![1]);
            if (code !== 0) return { canceled: true };
            // Only file:// URIs are readable here: a GVFS location (smb://,
            // dav://, mtp://) has no file:// match, and is refused with the
            // message below instead of failing silently later.
            // The match is backslash-aware: g_file_get_uri leaves `'` unencoded
            // (it is legal in a URI path) and g_variant_print escapes it as
            // `\'`, so a plain `[^']+` would truncate at the raw quote and
            // mangle a folder named e.g. "Mom's photos".
            const uri = (line.match(/'file:\/\/(?:[^'\\]|\\.)*'/) || [])[0];
            if (!uri) {
              throw Object.assign(new Error('That folder is a network or device location this app cannot read. Choose a folder on this computer.'), { statusCode: 400 });
            }
            // Decoded in two steps, in this order: the GVariant escaping first
            // (it escapes `'` as `\'` and `\` as `\\`), then the URI's own
            // percent-encoding. The URI is captured from gdbus output, so it is
            // not parsed with new URL().
            const raw = uri.replace(/^'file:\/\//, '').replace(/'$/, '');
            const unescaped = raw.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
            return { canceled: false, path: decodeURIComponent(unescaped) };
          }
          await new Promise((r) => setTimeout(r, 200));
        }
        if (!answered) {
          // The request was abandoned (timeout). Close it so the portal does
          // not leave its dialog on the user's screen after we already
          // reported a cancel. Best effort: a failure here must not change the
          // result we return.
          try {
            await execFileAsync('gdbus', [
              'call', '--session', '--dest', 'org.freedesktop.portal.Desktop',
              '--object-path', requestPath,
              '--method', 'org.freedesktop.portal.Request.Close',
            ], { timeout: 5000 });
          } catch (err: any) {
            logDetail('folder picker portal close failed', `message=${err?.message ?? 'none'}`);
          }
        }
        return { canceled: true };
      } finally {
        // Reap the monitor on every exit path: the call itself can fail
        // (gdbus missing, portal refusing) and a leaked monitor would
        // outlive each attempt.
        monitor.kill();
      }
    },
  };
}

// Read MEDIA_PICKER_BACKEND at call time so a test can flip it between calls.
export function defaultPickerChain(): PickerBackend[] {
  const forced = (process.env.MEDIA_PICKER_BACKEND || 'auto').trim().toLowerCase();
  const chain: PickerBackend[] = [];
  const add = (id: string, make: () => PickerBackend) => {
    if (forced === 'auto' || forced === id) chain.push(make());
  };
  if (process.platform === 'win32') {
    add('powershell', () => commandBackend('powershell', 'powershell.exe', [
      '-NoProfile', '-NonInteractive', '-STA', '-Command', WINDOWS_FOLDER_DIALOG_SCRIPT,
    ]));
    // PowerShell 7 ships as pwsh and is a working fallback where
    // powershell.exe is absent.
    add('pwsh', () => commandBackend('pwsh', 'pwsh', [
      '-NoProfile', '-NonInteractive', '-STA', '-Command', WINDOWS_FOLDER_DIALOG_SCRIPT,
    ]));
  }
  if (process.platform === 'darwin') {
    add('osascript', () => commandBackend('osascript', 'osascript', [
      '-e', 'POSIX path of (choose folder with prompt "Select a media folder")',
    ], osascriptCanceled));
  }
  add('zenity', () => commandBackend('zenity', 'zenity', ['--file-selection', '--directory', '--title=Select a media folder'], exitCodeOne));
  add('kdialog', () => commandBackend('kdialog', 'kdialog', ['--getexistingdirectory', os.homedir(), '--title', 'Select a media folder'], exitCodeOne));
  add('gtk4', () => gtk4PickerBackend());
  add('portal', () => portalPickerBackend());
  return chain;
}

export async function pickFolderNative(chain: PickerBackend[] = defaultPickerChain()): Promise<PickerResult> {
  for (const backend of chain) {
    try {
      return await backend.run();
    } catch (err: any) {
      // Every classification branch logs the id, exit code, signal and stderr,
      // so a user who sees "nothing happened" still leaves a trace.
      const detail = `code=${err?.code ?? 'none'} signal=${err?.signal ?? 'none'} killed=${Boolean(err?.killed)} stderr=${String(err?.stderr ?? '').trim() || 'none'} message=${err?.message ?? 'none'}`;
      if (err?.code === 'ENOENT') {
        logDetail(`folder picker backend unavailable: ${backend.id}`, detail);
        continue;
      }
      if (err?.statusCode) {
        // A backend refusal carries its own status and message (the portal's
        // GVFS refusal is statusCode 400). It must reach the client intact, so
        // it is re-thrown instead of being swallowed by the fall-through below.
        // Checked before every cancellation rule, so a refusal can never be
        // misread as a dismissal or as a timeout.
        logDetail(`folder picker backend refused: ${backend.id}`, detail);
        throw err;
      }
      if (err?.killed) {
        // Node killed the child (timeout): nobody answered the dialog.
        logDetail(`folder picker timed out: ${backend.id}`, detail);
        return { canceled: true };
      }
      if (err?.signal) {
        // Crashed on its own (signal without Node killing it) — not a dismissal.
        logDetail(`folder picker backend crashed: ${backend.id}`, detail);
        continue;
      }
      if (backend.isCancellation?.(err)) {
        logDetail(`folder picker canceled: ${backend.id}`, detail);
        return { canceled: true };
      }
      logDetail(`folder picker backend failed: ${backend.id}`, detail);
      continue;
    }
  }
  throw Object.assign(new Error('No native folder picker is available. Paste the folder path instead.'), { statusCode: 501 });
}

// Exposed so tests can drive the real backends without going through the chain.
export const __pickerBackends = { gtk4: gtk4PickerBackend, portal: portalPickerBackend };

export function createPickerGate() {
  let busy = false;
  return {
    isBusy: () => busy,
    run: async <T,>(fn: () => Promise<T>): Promise<T> => {
      if (busy) throw Object.assign(new Error('A folder picker is already open. Finish it first.'), { statusCode: 409 });
      busy = true;
      try { return await fn(); } finally { busy = false; }
    },
  };
}

export const pickerGate = createPickerGate();

router.post('/api/library/pick-folder', async (req, res) => {
  const blocked = browseGuard(req);
  if (blocked) return res.status(403).json({ error: blocked });
  try {
    const result = await pickerGate.run(() => pickFolderNative());
    if (result.canceled || !('path' in result)) return res.json({ canceled: true });
    const abs = path.resolve(expandUserPath(result.path));
    let st: fs.Stats;
    try {
      st = fs.statSync(abs);
    } catch {
      return res.status(404).json({ error: `Folder not found: ${abs}` });
    }
    if (!st.isDirectory()) return res.status(400).json({ error: `Not a folder: ${abs}` });
    res.json({ canceled: false, path: abs });
  } catch (err: any) {
    logDetail('folder picker failed', err);
    const status = Number(err?.statusCode) || 500;
    // Only an error that explicitly carries a statusCode may pass its own
    // message through (the portal's GVFS refusal). Every other failure gets
    // the canned copy, so a backend exception can never leak to the client.
    // The status must be a real HTTP status: Express throws on 0 or an
    // out-of-range value, which would turn the JSON answer into an HTML 500.
    const ownStatus = Number.isInteger(err?.statusCode) && err.statusCode >= 100 && err.statusCode <= 599
      ? err.statusCode
      : null;
    res.status(status === 501 ? 501 : status === 409 ? 409 : ownStatus ?? 500).json({
      error: status === 501
        ? 'No native folder picker is available on this system. Paste the folder path instead.'
        : status === 409
          ? 'A folder picker is already open. Finish it first.'
          : ownStatus
            ? String(err.message)
            : 'The folder picker could not open. Paste the folder path instead.',
    });
  }
});

