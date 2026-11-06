import { test } from 'node:test';
import assert from 'node:assert/strict';

import {explainError} from '../src/utils/explainError.ts';

const PRIVATE_ACCOUNT =
  'TikTok only lets an app that has passed its audit post to public accounts. Until the audit passes, this TikTok account has to be private and the post stays private.';

test('the TikTok private-account sentence becomes its own headline', () => {
  assert.equal(explainError(PRIVATE_ACCOUNT)?.title, 'TikTok needs a private account for now');
});

test('the TikTok private-account sentence does not blame Meta', () => {
  assert.ok(!(explainError(PRIVATE_ACCOUNT)?.message || '').includes('Meta'));
});

test('the TikTok private-account sentence says how to fix it', () => {
  assert.match(explainError(PRIVATE_ACCOUNT)?.steps.join(' ') || '', /Private/);
});

test('a revoked TikTok token asks for a reconnect', () => {
  const sentence = 'TikTok rejected the access token. Reconnect TikTok under API Connections, then publish again.';
  assert.equal(explainError(sentence)?.title, 'Reconnect TikTok');
});

test('a missing TikTok scope names the scopes', () => {
  const sentence =
    'The TikTok app is missing a scope this post needs. It needs video.upload and video.publish — check the app permissions in the TikTok developer portal.';
  assert.match(explainError(sentence)?.message || '', /video\.upload and video\.publish/);
});

test('an unimplemented channel is not reported as a refusal', () => {
  const sentence = 'Publishing to YouTube is not implemented in this build, so nothing was sent there.';
  assert.equal(explainError(sentence)?.title, 'This channel is not implemented yet');
});

test('an unknown error keeps a platform-neutral fallback', () => {
  const explained = explainError('some brand new platform error');
  assert.ok(!(explained?.message || '').includes('Meta'));
});
