/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * `import data from './x.wasm?base64'` → default export is the file's bytes as a base64 string.
 * file:// pages cannot fetch sibling files, so every binary asset is embedded this way.
 */
function base64Import(): Plugin {
  const SUFFIX = '?base64';
  return {
    name: 'codebuddy:base64-import',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!source.endsWith(SUFFIX)) return null;
      const resolved = await this.resolve(source.slice(0, -SUFFIX.length), importer, { skipSelf: true });
      return resolved ? resolved.id + SUFFIX : null;
    },
    load(id) {
      if (!id.endsWith(SUFFIX)) return null;
      const file = id.slice(0, -SUFFIX.length);
      this.addWatchFile(file);
      return `export default ${JSON.stringify(readFileSync(file).toString('base64'))};`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [base64Import(), react(), tailwindcss(), viteSingleFile({ removeViteModuleLoader: true })],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  worker: {
    // Classic (IIFE) workers only: Chrome refuses module workers from blob: URLs on file:// pages.
    format: 'iife',
    plugins: () => [base64Import()],
  },
  build: {
    target: 'es2022',
    // Everything must be inlined; the single-file plugin also raises these, set explicitly for clarity.
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 20_000,
    reportCompressedSize: false,
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
