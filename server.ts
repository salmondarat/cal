import express from 'express';
import 'dotenv/config';

import {
  PORT,
  APP_BASE,
  MEDIA_DIR,
  META_APP_ID,
  META_APP_SECRET,
  TIKTOK_CLIENT_KEY,
  TIKTOK_CLIENT_SECRET,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
} from './server/config.ts';
import { installGate } from './server/gate.ts';
import { router as oauthRouter } from './server/oauth.ts';
import { router as mediaRouter, detectFfmpeg } from './server/media.ts';
import { router as libraryRouter } from './server/library.ts';
import { router as fsRouter } from './server/fs.ts';
import { router as apiRouter } from './server/api.ts';
import { router as publicMediaRouter, publicBaseUrl } from './server/public-media.ts';
import { router as postsApiRouter } from './server/posts-api.ts';
import { router as workspaceApiRouter } from './server/workspace/api.ts';
import { startScheduler } from './server/publisher.ts';
import { localZone } from './server/posts.ts';

// The folder-picker helpers and the TikTok error mapper are imported by the
// test suite from this entry point.
export { pickFolderNative, createPickerGate, defaultPickerChain, __pickerBackends } from './server/fs.ts';
export { tiktokErrorSentence } from './server/tiktok.ts';

const app = express();
app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: false }));

installGate(app);
app.use(oauthRouter);
app.use(mediaRouter);
app.use(libraryRouter);
app.use(fsRouter);
app.use(apiRouter);
app.use(publicMediaRouter);
app.use(postsApiRouter);
app.use(workspaceApiRouter);

if (process.env.MEDIA_NO_LISTEN !== '1') {
  app.listen(PORT, () => {
    console.log(`[relate-oauth] listening on http://localhost:${PORT}`);
    console.log(`[relate-oauth] redirect base: ${APP_BASE}`);
    console.log(`[relate-oauth] media data dir: ${MEDIA_DIR}`);
    startScheduler();
    console.log(
      `[relate-publish] scheduler armed for ${localZone()}, public media base: ${publicBaseUrl() || 'none (platforms cannot download media)'}`,
    );
    void detectFfmpeg().then((tools) => {
      console.log(
        tools
          ? `[relate-oauth] video conversion: ${tools.source} ffmpeg`
          : '[relate-oauth] video conversion disabled (no ffmpeg): unsupported clips may not preview',
      );
    });
    if (!META_APP_ID || !META_APP_SECRET) console.warn('[relate-oauth] Meta sign-in is turned off because its app credentials are missing. See docs/platform-setup.md');
    if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET) console.warn('[relate-oauth] TikTok sign-in is turned off because its app credentials are missing. See docs/platform-setup.md');
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) console.warn('[relate-oauth] YouTube sign-in is turned off because its app credentials are missing. See docs/platform-setup.md');
  });
}

export { app };
