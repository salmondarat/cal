import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir(), 'cal-tiktok-errors-'));
process.env.MEDIA_NO_LISTEN = '1';
process.env.RELATE_DATA_DIR = path.join(TMP, 'data');
process.env.APP_PASSWORD = ''; // dotenv will not overwrite a set value

const { tiktokErrorSentence } = await import('../server.ts');

const TIKTOK_RAW =
  'Please review our integration guidelines at https://developers.tiktok.com/doc/content-sharing-guidelines/';

test('the unaudited-client error is replaced by a sentence about private accounts', () => {
  const sentence = tiktokErrorSentence('unaudited_client_can_only_post_to_private_accounts', TIKTOK_RAW);
  assert.equal(
    sentence,
    'TikTok only lets an app that has passed its audit post to public accounts. Until the audit passes, this TikTok account has to be private and the post stays private.',
  );
});

test('the unaudited-client error no longer leaks TikTok’s raw message', () => {
  const sentence = tiktokErrorSentence('unaudited_client_can_only_post_to_private_accounts', TIKTOK_RAW);
  assert.ok(!sentence.includes('Please review our integration guidelines'));
});

test('a revoked token tells the operator to reconnect', () => {
  assert.match(tiktokErrorSentence('access_token_invalid', 'token expired'), /Reconnect TikTok/);
});

test('a missing scope names the scopes the app needs', () => {
  assert.match(tiktokErrorSentence('scope_not_granted', 'missing scope'), /video\.upload and video\.publish/);
});

test('an unknown code keeps TikTok’s own message', () => {
  assert.equal(tiktokErrorSentence('brand_new_code', 'TikTok said something specific.'), 'TikTok said something specific.');
});

test('an unknown code without a message still names the code', () => {
  assert.match(tiktokErrorSentence('brand_new_code'), /brand_new_code/);
});
