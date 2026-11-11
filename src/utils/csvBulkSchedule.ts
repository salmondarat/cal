import { MediaItem, PlatformId, ScheduledPost } from '../types';
import { ALL_PLATFORM_IDS } from '../constants/platforms';

// A CSV row that passed validation. `rowNumber` is 1-based and counts the
// header line, so it matches the line number a spreadsheet would show.
export interface CsvScheduleRow {
  rowNumber: number;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm, '' when the row left it blank (caller's defaultTime wins)
  platforms: PlatformId[];
  media: string; // file name, matched against the media queue later
  caption: string;
  hashtags: string[];
}

// Minimal RFC-4180 parser: quoted fields, embedded commas/newlines,
// doubled quotes, CRLF. Not a general CSV library — just enough for
// hand-written or spreadsheet-exported schedule files.
function parseCsvFields(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      pushField();
    } else if (c === '\n') {
      pushRow();
    } else if (c === '\r') {
      // CRLF: the \n below closes the row
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) pushRow();
  return rows;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(\d{1,2}):(\d{2})$/;

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function normalizeTime(raw: string): string | null {
  const match = TIME_RE.exec(raw.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const min = Number(match[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function parseBulkScheduleCsv(text: string): { rows: CsvScheduleRow[]; errors: string[] } {
  // Excel's "CSV UTF-8" export prefixes a BOM; without stripping it the first
  // header cell would never match "date" and every row would be refused.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const rows: CsvScheduleRow[] = [];
  const errors: string[] = [];

  const table = parseCsvFields(text).filter((r) => r.some((f) => f.trim() !== ''));
  if (table.length === 0) {
    return { rows, errors: ['The CSV file is empty — a header row with date, platforms and media columns is required.'] };
  }

  // Header: case-insensitive, order-free; unknown columns become warnings.
  const header = table[0].map((h) => h.trim().toLowerCase());
  const columnIndex: Record<string, number> = {};
  header.forEach((name, idx) => {
    if (['date', 'time', 'platforms', 'media', 'caption', 'hashtags'].includes(name)) {
      columnIndex[name] = idx;
    } else if (name) {
      errors.push(`Warning: unknown column "${name}" is ignored.`);
    }
  });
  for (const required of ['date', 'platforms', 'media']) {
    if (columnIndex[required] === undefined) {
      return { rows: [], errors: [`The CSV header must include a "${required}" column.`] };
    }
  }

  const cell = (row: string[], name: string): string =>
    columnIndex[name] !== undefined ? (row[columnIndex[name]] || '').trim() : '';

  for (let i = 1; i < table.length; i++) {
    const tableRow = table[i];
    const rowNumber = i + 1; // header is line 1
    const fail = (message: string) => errors.push(`Row ${rowNumber}: ${message}`);

    const date = cell(tableRow, 'date');
    if (!date) fail('date is required (YYYY-MM-DD)');
    else if (!isValidDate(date)) fail(`invalid date "${date}" (expected YYYY-MM-DD)`);

    let time = '';
    const rawTime = cell(tableRow, 'time');
    if (rawTime) {
      const normalized = normalizeTime(rawTime);
      if (!normalized) fail(`invalid time "${rawTime}" (expected HH:mm)`);
      else time = normalized;
    }

    const platforms: PlatformId[] = [];
    const rawPlatforms = cell(tableRow, 'platforms');
    let platformsInvalid = false;
    if (!rawPlatforms) {
      fail('platforms is required (comma-separated platform ids)');
      platformsInvalid = true;
    } else {
      const seen = new Set<string>();
      for (const partRaw of rawPlatforms.split(/[,;]/)) {
        const part = partRaw.trim().toLowerCase();
        if (!part) continue;
        const matched = ALL_PLATFORM_IDS.find((id) => id === part);
        if (!matched) {
          fail(`unknown platform "${part}" (allowed: ${ALL_PLATFORM_IDS.join(', ')})`);
          platformsInvalid = true;
          continue;
        }
        if (!seen.has(matched)) {
          seen.add(matched);
          platforms.push(matched);
        }
      }
      // e.g. a platforms cell of ",,," — nothing valid, nothing unknown
      if (platforms.length === 0 && !platformsInvalid) {
        fail('platforms is required (comma-separated platform ids)');
        platformsInvalid = true;
      }
    }

    const media = cell(tableRow, 'media');
    if (!media) fail('media is required (a file name from the campaign media queue)');

    const hashtags = cell(tableRow, 'hashtags')
      .split(/\s+/)
      .filter(Boolean)
      .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));

    if (
      !date ||
      !isValidDate(date) ||
      (rawTime && !time) ||
      platforms.length === 0 ||
      !media
    ) {
      continue; // per-row errors do not abort the rest of the file
    }

    rows.push({
      rowNumber,
      date,
      time,
      platforms,
      media,
      caption: cell(tableRow, 'caption'),
      hashtags,
    });
  }

  return { rows, errors };
}

export function resolveCsvRowsToPosts(
  rows: CsvScheduleRow[],
  mediaItems: MediaItem[],
  campaignName: string,
  baseHashtags: string[],
  defaultTime: string,
): { posts: ScheduledPost[]; unmatched: CsvScheduleRow[]; ambiguities: string[] } {
  const posts: ScheduledPost[] = [];
  const unmatched: CsvScheduleRow[] = [];
  const ambiguities: string[] = [];
  const stamp = Date.now();

  rows.forEach((row, i) => {
    // A name that several queue items share is ambiguous: the first match is
    // used, but the operator is told so the queue can be renamed.
    const exactMatches = mediaItems.filter((m) => m.name === row.media);
    let item = exactMatches[0];
    if (exactMatches.length > 1) {
      ambiguities.push(
        `media name "${row.media}" matched ${exactMatches.length} items — the first was used`,
      );
    } else if (exactMatches.length === 0) {
      const ciMatches = mediaItems.filter(
        (m) => m.name.toLowerCase() === row.media.toLowerCase(),
      );
      item = ciMatches[0];
      if (ciMatches.length > 1) {
        ambiguities.push(
          `media name "${row.media}" matched ${ciMatches.length} items case-insensitively — the first was used`,
        );
      }
    }
    if (!item) {
      unmatched.push(row);
      return;
    }
    const isVideo = item.type.startsWith('video/');
    posts.push({
      id: `campaign-post-${stamp}-${i}`,
      title: `${campaignName} · ${item.name.split('.')[0]}`,
      campaignName,
      scheduledDate: row.date,
      scheduledTime: row.time || defaultTime,
      platforms: row.platforms,
      format: isVideo ? 'video' : 'image',
      media: [item],
      baseCaption:
        row.caption || `${campaignName} — scheduled from CSV row ${row.rowNumber}.`,
      baseHashtags: row.hashtags.length > 0 ? [...row.hashtags] : [...baseHashtags],
      platformOverrides: {},
      status: 'scheduled',
      createdAt: new Date().toISOString(),
    });
  });

  return { posts, unmatched, ambiguities };
}

// 3-row example CSV, downloaded via a data: URL like exportMediaManifestJSON.
export function downloadBulkScheduleCsvTemplate(): void {
  const csv = [
    'date,time,platforms,media,caption,hashtags',
    '2026-11-12,10:00,"instagram,tiktok",launch-teaser.mp4,"First teaser is live!","#Launch #Relate"',
    '2026-11-13,17:30,"instagram, youtube",hero.png,"See the full story behind the launch","#Launch #BehindTheScenes"',
    '2026-11-15,,threads,demo.mp4,"Demo day — no time set, so your default post time is used","#Relate"',
  ].join('\n');
  const href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute('href', href);
  downloadAnchor.setAttribute('download', 'bulk-schedule-template.csv');
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}
