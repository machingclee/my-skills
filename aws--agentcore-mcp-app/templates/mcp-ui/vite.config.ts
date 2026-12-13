import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';

/**
 * Single-file MCP App Vite config.
 *
 * `vite-plugin-singlefile` requires one HTML input per build invocation.
 * Use `yarn build` (which runs `scripts/build-all.mjs`) to compile every
 * `entries/*.html` component into `../app/{{AGENT_NAME}}/ui_dist/<name>.html`.
 */
const entryName = process.env.MCP_APP_ENTRY ?? 'sample_card';
const outDir = path.resolve(__dirname, '../app/{{AGENT_NAME}}/ui_dist');

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir,
    emptyOutDir: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      input: path.resolve(__dirname, 'entries', `${entryName}.html`),
      output: {
        // Flatten `entries/<name>.html` so it emits directly as `ui_dist/<name>.html`.
        entryFileNames: '[name].js',
      },
    },
  },
});
