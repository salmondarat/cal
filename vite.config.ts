import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  const oauthPort = env.OAUTH_SERVER_PORT || '8787';
  return {
    plugins: [
      react(),
      tailwindcss(),
      // TikTok's domain verifier fetches the verification file with a trailing
      // slash. Without this, that URL falls through to the SPA fallback and
      // returns index.html at 200 — no signature, so verification fails even
      // though the exact path serves the right bytes.
      {
        name: 'tiktok-verification-trailing-slash',
        configureServer(server) {
          server.middlewares.use((req, _res, next) => {
            if (req.url && /^\/tiktok[0-9A-Za-z]+\.txt\//.test(req.url)) {
              req.url = req.url.replace(/\.txt\/(?=$|\?)/, '.txt');
            }
            next();
          });
        },
      },
    ],
    resolve: {
      alias: {
        '@': import.meta.dirname,
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      // localtest.me resolves to 127.0.0.1 — used for Meta OAuth when
      // "localhost" is not accepted as an App Domain.
      allowedHosts: ['.localtest.me', '.trycloudflare.com', '.internalc.my.id'],
      fs: {
        // Vite's dev server serves project-root files on demand. The defaults
        // deny .env* — but NOT .secrets/, where OAuth tokens and the media
        // signing + session keys live, nor the backend source. Deny both.
        // server.js is the built backend (`pnpm build:server`); it must be
        // denied too or the whole API surface is readable on the dev port.
        deny: ['.env', '.env.*', '*.local', '*.{crt,pem}', '**/.secrets/**', '**/.secrets', 'server.ts', '/server.ts', 'server.js', '/server.js'],
      },
      proxy: {
        // changeOrigin must stay false: the backend's remote-client gate
        // (isLocalRequest) reads the original Host header. Vite's default of
        // true rewrites it to localhost and every client looks local.
        '/auth': { target: `http://localhost:${oauthPort}`, changeOrigin: false },
        '/api': { target: `http://localhost:${oauthPort}`, changeOrigin: false },
        '/gate': { target: `http://localhost:${oauthPort}`, changeOrigin: false },
      },
    },
  };
});
