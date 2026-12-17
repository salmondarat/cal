import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  backupTimestamp,
  createBackup,
  createPreMigrationBackup,
  listBackups,
  parseBackupTimestamp,
  pruneBackups,
} from '../server/workspace/backups.ts';
import { workspacePaths } from '../server/workspace/store.ts';

function makeDataDir(): string {
  const root = fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir();
  return fs.mkdtempSync(path.join(root, 'cal-ws-backups-'));
}

function writeStore(dataDir: string, contents: string): string {
  const paths = workspacePaths(dataDir);
  fs.mkdirSync(paths.dir, { recursive: true });
  fs.writeFileSync(paths.file, contents);
  return paths.file;
}

function at(iso: string): Date {
  return new Date(iso);
}

test('a backup is a byte-for-byte copy with a parseable timestamp', () => {
  const dataDir = makeDataDir();
  const paths = workspacePaths(dataDir);
  const source = writeStore(dataDir, '{"schemaVersion":1,"marker":"original"}');

  const copy = createBackup(paths, source, { now: at('2026-11-15T08:30:00.123Z') });

  assert.equal(copy.label, 'auto');
  assert.equal(copy.fileName, 'auto-2026-11-15T08-30-00-123Z.json');
  assert.equal(copy.createdAt, '2026-11-15T08:30:00.123Z');
  assert.deepEqual(fs.readFileSync(copy.path), fs.readFileSync(source));
  assert.equal(parseBackupTimestamp('2026-11-15T08-30-00-123Z'), '2026-11-15T08:30:00.123Z');
  assert.equal(backupTimestamp(at('2026-11-15T08:30:00.123Z')), '2026-11-15T08-30-00-123Z');
});

test('exceeding the retention limit removes the oldest automatic backup', () => {
  const dataDir = makeDataDir();
  const paths = workspacePaths(dataDir);
  const source = writeStore(dataDir, '{"schemaVersion":1}');
  const retention = 3;

  // Five automatic backups, one minute apart, with the limit applied each time.
  const kept: string[] = [];
  for (let index = 0; index < 5; index += 1) {
    const now = at(`2026-11-15T08:0${index}:00.000Z`);
    const copy = createBackup(paths, source, { retention, now });
    kept.push(copy.path);
  }

  const remaining = listBackups(paths);
  assert.equal(remaining.length, retention);

  // The newest three survive; the two oldest were removed.
  assert.deepEqual(
    remaining.map((entry) => entry.createdAt),
    ['2026-11-15T08:04:00.000Z', '2026-11-15T08:03:00.000Z', '2026-11-15T08:02:00.000Z'],
  );
  assert.equal(fs.existsSync(kept[0]), false);
  assert.equal(fs.existsSync(kept[1]), false);
  assert.ok(kept.slice(2).every((file) => fs.existsSync(file)));
});

test('rotation keeps safety copies even when they are older than the limit', () => {
  const dataDir = makeDataDir();
  const paths = workspacePaths(dataDir);
  const source = writeStore(dataDir, '{"schemaVersion":0}');

  const preMigration = createPreMigrationBackup(paths, 0, source, at('2026-11-01T00:00:00.000Z'));
  const manual = createBackup(paths, source, { label: 'manual', now: at('2026-11-02T00:00:00.000Z') });

  for (let index = 0; index < 4; index += 1) {
    createBackup(paths, source, { retention: 2, now: at(`2026-11-15T09:0${index}:00.000Z`) });
  }

  const entries = listBackups(paths);
  const automatic = entries.filter((entry) => entry.kind === 'automatic');
  const safety = entries.filter((entry) => entry.kind === 'safety');

  assert.equal(automatic.length, 2);
  assert.equal(safety.length, 2);
  assert.ok(fs.existsSync(preMigration.path));
  assert.ok(fs.existsSync(manual.path));
  assert.ok(safety.some((entry) => entry.label === 'pre-migrate-v0'));
  assert.ok(safety.some((entry) => entry.label === 'manual'));
});

test('pruneBackups validates the limit and reports what it removed', () => {
  const dataDir = makeDataDir();
  const paths = workspacePaths(dataDir);
  const source = writeStore(dataDir, '{}');

  assert.throws(() => pruneBackups(paths, 0), RangeError);
  assert.throws(() => pruneBackups(paths, 1.5), RangeError);

  for (let index = 0; index < 4; index += 1) {
    createBackup(paths, source, { now: at(`2026-11-15T10:0${index}:00.000Z`) });
  }

  const removed = pruneBackups(paths, 1);
  assert.equal(removed.length, 3);
  assert.ok(removed.every((file) => !fs.existsSync(file)));
  assert.equal(listBackups(paths).length, 1);
  assert.equal(listBackups(paths)[0].createdAt, '2026-11-15T10:03:00.000Z');

  // Pruning again at the limit is a no-op.
  assert.deepEqual(pruneBackups(paths, 1), []);
});

test('two backups in the same millisecond do not overwrite each other', () => {
  const dataDir = makeDataDir();
  const paths = workspacePaths(dataDir);
  const source = writeStore(dataDir, '{}');
  const now = at('2026-11-15T11:00:00.000Z');

  const first = createBackup(paths, source, { now });
  const second = createBackup(paths, source, { now });

  assert.notEqual(first.path, second.path);
  assert.equal(listBackups(paths).length, 2);
});

test('listBackups ignores foreign files and a missing directory', () => {
  const dataDir = makeDataDir();
  const paths = workspacePaths(dataDir);

  assert.deepEqual(listBackups(paths), []);

  fs.mkdirSync(paths.backups, { recursive: true });
  fs.writeFileSync(path.join(paths.backups, 'notes.txt'), 'not a backup');
  fs.writeFileSync(path.join(paths.backups, '.workspace.123.tmp'), '{');

  assert.deepEqual(listBackups(paths), []);

  const source = writeStore(dataDir, '{}');
  createBackup(paths, source, { now: at('2026-11-15T12:00:00.000Z') });
  assert.equal(listBackups(paths).length, 1);
});
