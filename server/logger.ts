import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.ts';

export function logDetail(scope: string, detail: unknown) {
  const text = detail instanceof Error ? detail.message : typeof detail === 'string' ? detail : 'unknown error';
  console.warn(`[relate-oauth] ${scope}: ${text}`);
}


const LOG_DIR = path.join(DATA_DIR, 'logs');
export const LOG_FILE = path.join(LOG_DIR, 'publish.jsonl');

// ---------- Publishing: audit log ----------

export function logPublish(event: string, fields: Record<string, unknown> = {}) {
  const line: Record<string, unknown> = { ts: new Date().toISOString(), event, ...fields };
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(line)}\n`);
  } catch (err) {
    logDetail('publish log write failed', err);
  }
  const error = typeof line.error === 'string' ? ` — ${line.error}` : '';
  console.log(`[relate-publish] ${line.ts} ${event} ${line.postId || '-'} ${line.platform || '-'}${error}`);
}

export function readPublishLog(limit: number, postId?: string) {
  let raw: string;
  try {
    raw = fs.readFileSync(LOG_FILE, 'utf8');
  } catch {
    return [];
  }
  const lines = raw.split('\n').filter(Boolean);
  const out: any[] = [];
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    try {
      const entry = JSON.parse(lines[i]);
      if (!postId || entry.postId === postId) out.push(entry);
    } catch {}
  }
  return out;
}
