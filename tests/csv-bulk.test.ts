import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseBulkScheduleCsv,
  resolveCsvRowsToPosts,
} from '../src/utils/csvBulkSchedule.ts';
import type { MediaItem } from '../src/types/index.ts';

function media(name: string, type = 'image/png'): MediaItem {
  return {
    id: `server/2026-11-01/${name}`,
    name,
    url: `/api/storage/media/file?date=2026-11-01&name=${encodeURIComponent(name)}`,
    size: 1024,
    type,
    serverManaged: true,
  };
}

const ITEMS: MediaItem[] = [
  media('launch-teaser.mp4', 'video/mp4'),
  media('hero.png'),
  media('Behind The Scenes.png'),
];

test('happy path: multi-column parse with platform validation and hashtag normalization', () => {
  const csv = [
    'date,time,platforms,media,caption,hashtags',
    '2026-11-12,10:00,"instagram,tiktok",launch-teaser.mp4,"First teaser is live!",Launch Relate',
    '2026-11-13,17:30,"instagram; youtube",hero.png,"Full story",#Launch',
    '2026-11-15,,threads,hero.png,',
  ].join('\n');

  const { rows, errors } = parseBulkScheduleCsv(csv);
  assert.equal(errors.length, 0);
  assert.equal(rows.length, 3);

  assert.equal(rows[0].date, '2026-11-12');
  assert.equal(rows[0].time, '10:00');
  assert.deepEqual(rows[0].platforms, ['instagram', 'tiktok']);
  assert.equal(rows[0].media, 'launch-teaser.mp4');
  assert.equal(rows[0].caption, 'First teaser is live!');
  // '#'-tolerant: bare tags get the # prefix
  assert.deepEqual(rows[0].hashtags, ['#Launch', '#Relate']);

  // semicolon separators and stray spaces are handled
  assert.deepEqual(rows[1].platforms, ['instagram', 'youtube']);
  assert.deepEqual(rows[1].hashtags, ['#Launch']);

  // time is optional; it stays '' so the caller's defaultTime is used
  assert.equal(rows[2].time, '');
  assert.deepEqual(rows[2].platforms, ['threads']);
  assert.deepEqual(rows[2].hashtags, []);
});

test('quoted fields with embedded commas and newlines are parsed intact', () => {
  const csv = [
    'date,platforms,media,caption,hashtags',
    '"2026-11-12","instagram","a, b.png","Line one\nLine two, with comma","#Tag"',
  ].join('\n');

  const { rows, errors } = parseBulkScheduleCsv(csv);
  assert.equal(errors.length, 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].media, 'a, b.png');
  assert.equal(rows[0].caption, 'Line one\nLine two, with comma');
  assert.equal(rows[0].date, '2026-11-12');
});

test('row errors are collected without aborting the rest of the file', () => {
  const csv = [
    'date,time,platforms,media,caption,hashtags',
    '2026-1-1,10:00,instagram,hero.png,bad date,',
    '2026-11-12,25:99,instagram,hero.png,bad time,',
    '2026-11-12,10:00,twitter,hero.png,unknown platform,',
    '2026-11-12,10:00,instagram,,missing media,',
    '2026-11-12,10:00,instagram,hero.png,fine,',
    ',,,,,',
  ].join('\n');

  const { rows, errors } = parseBulkScheduleCsv(csv);
  // only the good row survives
  assert.equal(rows.length, 1);
  assert.equal(rows[0].caption, 'fine');

  const rowErrors = errors.filter((e) => !e.startsWith('Warning:'));
  assert.equal(rowErrors.length, 4);
  assert.match(rowErrors[0], /Row 2: invalid date/);
  assert.match(rowErrors[1], /Row 3: invalid time/);
  assert.match(rowErrors[2], /Row 4: unknown platform "twitter"/);
  assert.match(rowErrors[3], /Row 5: media is required/);
});

test('unknown header columns become warnings, not errors', () => {
  const csv = [
    'date,platforms,media,notes',
    '2026-11-12,instagram,hero.png,extra column',
  ].join('\n');

  const { rows, errors } = parseBulkScheduleCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^Warning: unknown column "notes"/);
});

test('header names are case-insensitive and order-free', () => {
  const csv = [
    'PLATFORMS,Media,Date,Time',
    'instagram,hero.png,2026-11-12,09:05',
  ].join('\n');

  const { rows, errors } = parseBulkScheduleCsv(csv);
  assert.equal(errors.length, 0);
  assert.deepEqual(rows[0].platforms, ['instagram']);
  assert.equal(rows[0].date, '2026-11-12');
  assert.equal(rows[0].time, '09:05');
});

test('missing required header columns abort with one clear error', () => {
  const { rows, errors } = parseBulkScheduleCsv('date,caption\n2026-11-12,hi');
  assert.equal(rows.length, 0);
  assert.ok(errors.some((e) => /"platforms"/.test(e)));
});

test('resolveCsvRowsToPosts: exact match first, then case-insensitive; unmatched reported', () => {
  const { rows } = parseBulkScheduleCsv(
    [
      'date,platforms,media',
      '2026-11-12,instagram,launch-teaser.mp4',
      '2026-11-13,threads,behind the scenes.png',
      '2026-11-14,tiktok,missing-file.png',
    ].join('\n'),
  );
  const { posts, unmatched } = resolveCsvRowsToPosts(rows, ITEMS, 'Winter Launch', ['#Winter'], '11:00');
  assert.equal(posts.length, 2);
  assert.equal(unmatched.length, 1);
  assert.equal(unmatched[0].media, 'missing-file.png');
});

test('UTF-8 BOM and CRLF line endings are handled', () => {
  // Excel "CSV UTF-8" exports: BOM prefix + \r\n endings + a quoted comma.
  const csv =
    '\uFEFFdate,time,platforms,media,caption,hashtags\r\n' +
    '2026-11-12,10:00,instagram,hero.png,"Hello, world",#Hi\r\n';

  const { rows, errors } = parseBulkScheduleCsv(csv);
  assert.equal(errors.length, 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, '2026-11-12');
  assert.equal(rows[0].time, '10:00');
  assert.deepEqual(rows[0].platforms, ['instagram']);
  assert.equal(rows[0].caption, 'Hello, world');
  assert.deepEqual(rows[0].hashtags, ['#Hi']);
});

test('duplicate media names are flagged as ambiguous, the first item is used', () => {
  const { rows } = parseBulkScheduleCsv(
    'date,platforms,media\n2026-11-12,instagram,hero.png',
  );

  // exact-name duplicate
  const exactDup: MediaItem[] = [
    { ...media('hero.png'), id: 'server/2026-11-01/hero.png' },
    { ...media('hero.png'), id: 'server/2026-11-02/hero.png' },
  ];
  const exact = resolveCsvRowsToPosts(rows, exactDup, 'C', ['#C'], '11:00');
  assert.equal(exact.posts.length, 1);
  assert.equal(exact.posts[0].media[0].id, 'server/2026-11-01/hero.png');
  assert.equal(exact.unmatched.length, 0);
  assert.equal(exact.ambiguities.length, 1);
  assert.match(exact.ambiguities[0], /matched 2 items — the first was used/);

  // case-insensitive duplicate (no exact match, two CI matches)
  const ciDup: MediaItem[] = [
    { ...media('Hero.PNG'), id: 'server/2026-11-01/Hero.PNG' },
    { ...media('HERO.png'), id: 'server/2026-11-02/HERO.png' },
  ];
  const ci = resolveCsvRowsToPosts(rows, ciDup, 'C', ['#C'], '11:00');
  assert.equal(ci.posts.length, 1);
  assert.equal(ci.posts[0].media[0].id, 'server/2026-11-01/Hero.PNG');
  assert.equal(ci.ambiguities.length, 1);
  assert.match(ci.ambiguities[0], /case-insensitively/);

  // a unique name stays silent
  const unique = resolveCsvRowsToPosts(rows, [media('hero.png')], 'C', ['#C'], '11:00');
  assert.equal(unique.ambiguities.length, 0);
});

test('resolveCsvRowsToPosts maps date, time (with default), caption and hashtags', () => {
  const { rows } = parseBulkScheduleCsv(
    [
      'date,time,platforms,media,caption,hashtags',
      '2026-11-12,10:00,instagram,launch-teaser.mp4,Teaser day,#Tease',
      '2026-11-15,,threads,hero.png,,',
    ].join('\n'),
  );
  const { posts } = resolveCsvRowsToPosts(rows, ITEMS, 'Winter Launch', ['#Winter'], '11:00');

  const videoPost = posts[0];
  assert.equal(videoPost.id.startsWith('campaign-post-'), true);
  assert.equal(videoPost.campaignName, 'Winter Launch');
  assert.equal(videoPost.scheduledDate, '2026-11-12');
  assert.equal(videoPost.scheduledTime, '10:00');
  assert.deepEqual(videoPost.platforms, ['instagram']);
  assert.equal(videoPost.format, 'video'); // from the media MIME type
  assert.deepEqual(videoPost.media, [ITEMS[0]]);
  assert.equal(videoPost.baseCaption, 'Teaser day');
  assert.deepEqual(videoPost.baseHashtags, ['#Tease']);
  assert.equal(videoPost.status, 'scheduled');

  // row without time uses the caller's default, without hashtag falls back to campaign tags
  const defaultPost = posts[1];
  assert.equal(defaultPost.scheduledTime, '11:00');
  assert.equal(defaultPost.format, 'image');
  assert.equal(defaultPost.baseCaption.startsWith('Winter Launch'), true);
  assert.deepEqual(defaultPost.baseHashtags, ['#Winter']);
});

test('resolveCsvRowsToPosts keeps CSV rows exactly as specified (no cadence shifting)', () => {
  const { rows } = parseBulkScheduleCsv(
    'date,platforms,media\n2026-12-01,instagram,hero.png\n2026-12-05,instagram,hero.png\n2026-12-02,instagram,hero.png',
  );
  const { posts } = resolveCsvRowsToPosts(rows, ITEMS, 'Winter Launch', ['#Winter'], '11:00');
  assert.deepEqual(
    posts.map((p) => p.scheduledDate),
    ['2026-12-01', '2026-12-05', '2026-12-02'],
  );
});
