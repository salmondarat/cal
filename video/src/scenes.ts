export type SceneKind = 'title' | 'shot' | 'callout' | 'end';

export interface Scene {
  kind: SceneKind;
  /** File name inside public/shots (without extension). */
  shot?: string;
  eyebrow?: string;
  title?: string;
  detail?: string;
  callout?: {label: string; value: string};
  durationInFrames: number;
}

const SECOND = 30;

/**
 * The audit demo: every scene points at a real screenshot captured from the
 * live app, and the captions describe what the reviewer is looking at.
 */
export const SCENES: Scene[] = [
  {
    kind: 'title',
    eyebrow: 'TikTok app review',
    title: 'Relate Social — Content Posting API',
    detail:
      'A complete end-to-end demo: connect the account, compose a post, run the pre-flight checks, and publish directly to TikTok.',
    durationInFrames: 4 * SECOND,
  },
  {
    kind: 'shot',
    shot: '01-dashboard',
    eyebrow: 'The app',
    title: 'Relate Social at relate.internalc.my.id',
    detail:
      'A self-hosted scheduler. The reviewer opens the same public URL that is linked in the app listing.',
    durationInFrames: 5 * SECOND,
  },
  {
    kind: 'shot',
    shot: '02-connections-tiktok',
    eyebrow: 'Connect',
    title: 'The account is connected with explicit scopes',
    detail:
      'OAuth granted video.list, video.publish, video.upload and user.info.basic. The tokens stay in the local backend — the browser only ever sees a masked preview.',
    durationInFrames: 7 * SECOND,
  },
  {
    kind: 'shot',
    shot: '03-composer-empty',
    eyebrow: 'Compose',
    title: 'One composer for caption, media and schedule',
    detail:
      'The caption, the media list, the per-platform overrides and the publish time all live in a single form.',
    durationInFrames: 5 * SECOND,
  },
  {
    kind: 'shot',
    shot: '04-composer-filled',
    eyebrow: 'Compose',
    title: 'A real 1080x1920 MP4, ready for TikTok',
    detail:
      'The video is attached from the operator’s own disk. TikTok is the only selected channel, and the publish time is set.',
    durationInFrames: 7 * SECOND,
  },
  {
    kind: 'shot',
    shot: '05-run-checks',
    eyebrow: 'Validate',
    title: 'Pre-flight checks before anything is sent',
    detail:
      'Run checks validates the media, the caption length and every connected account against the platform’s own limits — without sending a post.',
    durationInFrames: 7 * SECOND,
  },
  {
    kind: 'end',
    eyebrow: 'What the reviewer sees',
    title: 'Direct post, no public URL required',
    detail:
      'Videos are uploaded byte-for-byte to TikTok from disk (FILE_UPLOAD). Tokens and drafts stay on the operator’s machine.',
    durationInFrames: 5 * SECOND,
  },
];

export const TOTAL_DURATION = SCENES.reduce((sum, scene) => sum + scene.durationInFrames, 0);
