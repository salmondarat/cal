// Backup helpers for the workspace store.
//
// A backup is a byte-for-byte copy of `workspace.json` in the backups
// directory, named `<label>-<timestamp>.json`. Two families exist:
//   - automatic backups (`auto`, the rotation-managed ones) — bounded by the
//     retention limit, oldest first out;
//   - safety copies (`pre-migrate`, `pre-import`, `pre-restore`, `manual`) —
//     never removed by rotation, because they exist precisely to undo a
//     destructive operation.
//
// Everything is filesystem-only and synchronous: a backup is written before the
// operation it protects, so the ordering is guaranteed without extra state.

import fs from 'node:fs';
import path from 'node:path';
import type { WorkspacePaths } from './store.ts';

/** Label prefix of rotation-managed backups. */
export const AUTO_BACKUP_LABEL = 'auto';

/** `<label>-<timestamp>.json`, where the label may itself contain dashes. */
const BACKUP_FILE_PATTERN = /^(.*?)-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.json$/;

export interface BackupCopy {
  path: string;
  fileName: string;
  label: string;
  createdAt: string;
}

export interface BackupEntry extends BackupCopy {
  /** Automatic backups rotate; safety copies are kept until deleted by hand. */
  kind: 'automatic' | 'safety';
}

export interface BackupOptions {
  /** Backup label. Defaults to the automatic label. */
  label?: string;
  /**
   * How many automatic backups to keep. When set, the oldest automatic
   * backups beyond the limit are deleted. Safety copies are never pruned.
   */
  retention?: number;
  /** Clock injection for deterministic tests. */
  now?: Date;
}

/** File-safe timestamp, e.g. `2026-11-15T08-30-00-123Z`. */
export function backupTimestamp(now: Date = new Date()): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

/** Reverses `backupTimestamp`: `2026-11-15T08-30-00-123Z` → ISO instant. */
export function parseBackupTimestamp(stamp: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(stamp);
  if (!match) throw new RangeError(`Not a backup timestamp: ${stamp}`);
  const [, date, hours, minutes, seconds, millis] = match;
  return `${date}T${hours}:${minutes}:${seconds}.${millis}Z`;
}

function backupKind(label: string): BackupEntry['kind'] {
  return label === AUTO_BACKUP_LABEL || label.startsWith(`${AUTO_BACKUP_LABEL}-`)
    ? 'automatic'
    : 'safety';
}

/**
 * Finds a free filename for a backup taken at `now`. Two backups in the same
 * millisecond are distinct files rather than one overwriting the other.
 */
function reserveDestination(backupsDir: string, label: string, now: Date): { dest: string; createdAt: string } {
  let millis = now.getTime();
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const instant = new Date(millis);
    const dest = path.join(backupsDir, `${label}-${backupTimestamp(instant)}.json`);
    if (!fs.existsSync(dest)) return { dest, createdAt: instant.toISOString() };
    millis += 1;
  }
  throw new Error(`Could not find a free backup filename for label "${label}".`);
}

/**
 * Copies `sourceFile` into `paths.backups` under `label`. The copy is literal —
 * byte-for-byte — so a restored backup is exactly what was on disk.
 */
export function copyToBackups(
  paths: WorkspacePaths,
  label: string,
  sourceFile: string,
  now: Date = new Date(),
): BackupCopy {
  fs.mkdirSync(paths.backups, { recursive: true });
  const { dest, createdAt } = reserveDestination(paths.backups, label, now);
  fs.copyFileSync(sourceFile, dest);
  return { path: dest, fileName: path.basename(dest), label, createdAt };
}

/** Every backup on disk, newest first. A missing backups directory is empty. */
export function listBackups(paths: WorkspacePaths): BackupEntry[] {
  let names: string[];
  try {
    names = fs.readdirSync(paths.backups);
  } catch {
    return [];
  }

  const entries: BackupEntry[] = [];
  for (const fileName of names) {
    const match = BACKUP_FILE_PATTERN.exec(fileName);
    if (!match) continue; // ignores temp files and anything not one of ours
    const [, label, stamp] = match;
    entries.push({
      path: path.join(paths.backups, fileName),
      fileName,
      label,
      createdAt: parseBackupTimestamp(stamp),
      kind: backupKind(label),
    });
  }

  return entries.sort((a, b) => {
    if (a.createdAt === b.createdAt) return a.fileName < b.fileName ? 1 : -1;
    return a.createdAt < b.createdAt ? 1 : -1;
  });
}

/**
 * Deletes the oldest automatic backups until at most `retention` remain.
 * Safety copies (pre-migration, pre-import, pre-restore, manual) are never
 * touched. Returns the removed paths, oldest first.
 */
export function pruneBackups(paths: WorkspacePaths, retention: number): string[] {
  if (!Number.isInteger(retention) || retention < 1) {
    throw new RangeError(`Backup retention must be a positive integer: ${retention}`);
  }

  const automatic = listBackups(paths).filter((entry) => entry.kind === 'automatic');
  if (automatic.length <= retention) return [];

  const removed: string[] = [];
  for (const entry of automatic.slice(retention)) {
    fs.rmSync(entry.path, { force: true });
    removed.push(entry.path);
  }
  return removed;
}

/**
 * Creates a backup and, when a retention limit is supplied, rotates the
 * automatic backups down to it. Safety labels bypass rotation.
 */
export function createBackup(
  paths: WorkspacePaths,
  sourceFile: string,
  options: BackupOptions = {},
): BackupCopy {
  const label = options.label ?? AUTO_BACKUP_LABEL;
  const copy = copyToBackups(paths, label, sourceFile, options.now);
  if (options.retention !== undefined) pruneBackups(paths, options.retention);
  return copy;
}

/** Pre-migration safety copy, e.g. `pre-migrate-v0-2026-11-15T08-30-00-123Z.json`. */
export function createPreMigrationBackup(
  paths: WorkspacePaths,
  fromVersion: number,
  sourceFile: string,
  now: Date = new Date(),
): BackupCopy {
  return copyToBackups(paths, `pre-migrate-v${fromVersion}`, sourceFile, now);
}
