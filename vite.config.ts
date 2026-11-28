import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      sourcemap: false,
      chunkSizeWarningLimit: 1200,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: (() => {
      const isHostedPreview =
        process.env.DISABLE_HMR === 'true' ||
        Boolean(process.env.K_SERVICE) ||
        Boolean(process.env.APP_URL && process.env.APP_URL.includes('.run.app'));
      const hmrEnabled = process.env.FORCE_HMR === 'true' ? true : !isHostedPreview;
      return {
        // HMR is disabled in AI Studio Preview (Cloud Run proxy blocks HMR WebSockets)
        // while staying enabled automatically for local development (localhost).
        hmr: hmrEnabled,
        ws: hmrEnabled ? undefined : (false as const),
        watch: hmrEnabled ? {} : null,
      };
    })(),
  };
});
