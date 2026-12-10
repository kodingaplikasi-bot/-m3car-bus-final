import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  const localFirebasePath = path.resolve(__dirname, 'firebase-applet-config.json');
  let localFirebaseFallback: Record<string, string> = {};
  if (fs.existsSync(localFirebasePath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(localFirebasePath, 'utf8'));
      if (raw && typeof raw === 'object') {
        // Only Firebase Web SDK fields may enter the browser bundle.
        const publicKeys = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'firestoreDatabaseId'];
        for (const key of publicKeys) {
          if (typeof raw[key] === 'string') localFirebaseFallback[key] = raw[key];
        }
      }
    } catch {
      localFirebaseFallback = {};
    }
  }

  return {
    define: {
      __M3CAR_FIREBASE_FALLBACK__: JSON.stringify(localFirebaseFallback),
    },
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
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
