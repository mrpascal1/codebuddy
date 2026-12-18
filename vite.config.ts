/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, sep } from 'node:path';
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

/**
 * Writes THIRD-PARTY-NOTICES.txt next to index.html: every npm package whose code ends up in the
 * single file (main bundle and the inlined workers), with its license text, as their licenses
 * require when the file is redistributed. Vite's own `build.license` only sees the main bundle.
 */
const bundledModules = new Set<string>();
// Tailwind resolves the package @imports in styles.css itself, so they never enter the module graph.
function cssImportedPackages(): string[] {
  const css = readFileSync(fileURLToPath(new URL('./src/styles.css', import.meta.url)), 'utf8');
  return [...css.matchAll(/^@import\s+["']([^."'/][^"']*)["']/gm)].map(([, spec]) => {
    const parts = spec!.split('/');
    return spec!.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  });
}
const LICENSE_FILE = /^(licen[sc]e|copying|ofl)/i;
const NOTICE_FILE = /^notice/i;

function collectModules(): Plugin {
  return {
    name: 'codebuddy:collect-modules',
    apply: 'build',
    // Only modules whose code survives tree-shaking; CSS is extracted, so its rendered length is 0.
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, info] of Object.entries(chunk.modules)) {
          if (info.renderedLength > 0 || /\.css($|\?)/.test(id)) bundledModules.add(id);
        }
      }
    },
  };
}

function packageRoot(file: string): string | null {
  const marker = `${sep}node_modules${sep}`;
  const at = file.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = file.slice(at + marker.length).split(sep);
  const name = rest[0]?.startsWith('@') ? rest.slice(0, 2).join(sep) : rest[0];
  return name ? file.slice(0, at + marker.length) + name : null;
}

function thirdPartyNotices(): Plugin {
  return {
    name: 'codebuddy:third-party-notices',
    apply: 'build',
    generateBundle() {
      const roots = new Set<string>();
      for (const id of bundledModules) {
        if (id.startsWith('\0')) continue;
        const root = packageRoot(id.split('?')[0]!);
        if (root) roots.add(root);
      }
      for (const name of cssImportedPackages()) roots.add(join(process.cwd(), 'node_modules', ...name.split('/')));
      const entries = [...roots]
        .filter((root) => existsSync(join(root, 'package.json')))
        .map((root) => {
          const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
          const files = readdirSync(root);
          const read = (re: RegExp) =>
            files.filter((f) => re.test(f)).map((f) => readFileSync(join(root, f), 'utf8').trim());
          const license = read(LICENSE_FILE);
          if (license.length === 0) this.warn(`No license file in ${pkg.name}; listing its license field only.`);
          const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
          return {
            name: String(pkg.name),
            version: String(pkg.version),
            id: typeof pkg.license === 'string' ? pkg.license : 'see license text',
            url: pkg.homepage ?? repo ?? '',
            texts: [...license, ...read(NOTICE_FILE)],
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      const rule = '='.repeat(78);
      const out = [
        'CodeBuddy includes the following third-party software in its single HTML file.',
        'Each package is listed with its version, license and full license text.',
        '',
        ...entries.map((e) => `- ${e.name} ${e.version} (${e.id})`),
        '',
        ...entries.flatMap((e) => [
          rule,
          `${e.name} ${e.version}`,
          `License: ${e.id}`,
          ...(e.url ? [`Source: ${e.url}`] : []),
          rule,
          '',
          ...(e.texts.length ? e.texts.flatMap((t) => [t, '']) : ['(No license file shipped in the package.)', '']),
        ]),
      ].join('\n');
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: out });
    },
  };
}

const appVersion = String((JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version);

export default defineConfig({
  base: './',
  // Shown in exported reports.
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  plugins: [
    base64Import(),
    react(),
    tailwindcss(),
    viteSingleFile({ removeViteModuleLoader: true }),
    collectModules(),
    thirdPartyNotices(),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  worker: {
    // Classic (IIFE) workers only: Chrome refuses module workers from blob: URLs on file:// pages.
    format: 'iife',
    plugins: () => [base64Import(), collectModules()],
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
