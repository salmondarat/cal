import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ---------- Path containment helpers ----------

export interface BrowseRoot {
  name: string;
  path: string;
  kind: 'home' | 'volume' | 'custom';
}

export function normalizePath(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

export function isPathInside(candidate: string, roots: BrowseRoot[]): boolean {
  const target = normalizePath(path.resolve(candidate));
  return roots.some((root) => {
    const base = normalizePath(path.resolve(root.path));
    return target === base || target.startsWith(base + path.sep);
  });
}

export function isInsideRoot(candidate: string, roots: BrowseRoot[]): boolean {
  let target: string;
  try {
    target = normalizePath(fs.realpathSync(candidate));
  } catch {
    return false;
  }
  return roots.some((root) => {
    let base: string;
    try {
      base = normalizePath(fs.realpathSync(root.path));
    } catch {
      return false;
    }
    return target === base || target.startsWith(base + path.sep);
  });
}

export function expandUserPath(input: string): string {
  let p = input.trim().replace(/^"(.*)"$/, '$1');
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) {
    p = path.join(os.homedir(), p.slice(1));
  }
  p = p.replace(/%([^%]+)%/g, (m, name) => process.env[name] ?? m);
  return path.resolve(p);
}
