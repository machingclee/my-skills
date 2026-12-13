#!/usr/bin/env node
/**
 * Build all MCP App components in `entries/*.html` into self-contained single-file
 * HTML bundles under `../app/{{AGENT_NAME}}/ui_dist/<name>.html`.
 *
 * Usage:
 *   node scripts/build-all.mjs                  # builds every entries/*.html
 *   node scripts/build-all.mjs --only my_card   # builds only entries/my_card.html
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENTRIES_DIR = path.join(ROOT_DIR, 'entries');
const OUT_DIR = path.resolve(ROOT_DIR, '../app/{{AGENT_NAME}}/ui_dist');

function parseArgs(argv) {
  const onlyIdx = argv.indexOf('--only');
  if (onlyIdx !== -1 && argv[onlyIdx + 1]) {
    return { only: argv[onlyIdx + 1].replace(/\.html$/, '') };
  }
  return { only: null };
}

async function main() {
  const { only } = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(ENTRIES_DIR)) {
    throw new Error(`Entries directory not found: ${ENTRIES_DIR}`);
  }

  let htmlFiles = fs
    .readdirSync(ENTRIES_DIR)
    .filter((f) => f.endsWith('.html'))
    .sort();

  if (only) {
    const target = `${only}.html`;
    if (!htmlFiles.includes(target)) {
      throw new Error(
        `Entry "${only}" not found in ${ENTRIES_DIR}. Available: ${htmlFiles.join(', ')}`,
      );
    }
    htmlFiles = [target];
  } else {
    // Full build: clean stale bundles from ui_dist/ once before building all entries.
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log(`Building ${htmlFiles.length} MCP App bundle(s) into ${OUT_DIR}...\n`);

  for (const file of htmlFiles) {
    const name = file.replace(/\.html$/, '');
    const entryPath = path.join(ENTRIES_DIR, file);
    const tmpOutDir = path.join(ROOT_DIR, '.tmp-dist', name);

    fs.rmSync(tmpOutDir, { recursive: true, force: true });

    await build({
      root: ROOT_DIR,
      configFile: false,
      logLevel: 'warn',
      plugins: [react(), viteSingleFile()],
      build: {
        outDir: tmpOutDir,
        emptyOutDir: true,
        cssCodeSplit: false,
        assetsInlineLimit: 100_000_000,
        rollupOptions: {
          input: entryPath,
        },
      },
    });

    // Vite preserves the relative path `entries/<name>.html` inside tmpOutDir.
    const emittedHtml = path.join(tmpOutDir, 'entries', file);
    const finalHtml = path.join(OUT_DIR, file);
    if (!fs.existsSync(emittedHtml)) {
      throw new Error(`Expected single-file output not found at ${emittedHtml}`);
    }
    fs.copyFileSync(emittedHtml, finalHtml);

    const sizeKb = (fs.statSync(finalHtml).size / 1024).toFixed(1);
    console.log(`  ✓ ${name} -> ui_dist/${file} (${sizeKb} kB)`);
  }

  fs.rmSync(path.join(ROOT_DIR, '.tmp-dist'), { recursive: true, force: true });
  console.log('\nAll MCP App bundles built successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
