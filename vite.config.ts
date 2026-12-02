import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The SDK's main entry pulls in node:crypto (request signing). The browser only needs the
// DisplayUnit class, which is dependency-free, so the bare specifier is pointed at that file.
// Type imports from '@predyxcom/partner-sdk' are erased and still check against the full SDK.
const sdkDisplayUnit = fileURLToPath(new URL('../partner-sdk/src/display-unit.ts', import.meta.url));
const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const sdkRoot = fileURLToPath(new URL('../partner-sdk', import.meta.url));

export default defineConfig(({ mode }) => {
  const bundle = mode === 'bundle';
  // The component book (npm run book) inlines one classic-script build, so its page also works
  // when opened straight from disk.
  const book = mode === 'book';
  return {
    resolve: { alias: [{ find: /^@predyxcom\/partner-sdk$/, replacement: sdkDisplayUnit }] },
    server: { fs: { allow: [projectRoot, sdkRoot] } },
    build: {
      target: 'es2022',
      emptyOutDir: !bundle && !book,
      outDir: book ? 'dist/book' : 'dist',
      sourcemap: !book,
      lib: {
        // The ES build has a second entry, `core` (no elements registered), sharing one chunk.
        entry:
          bundle || book
            ? fileURLToPath(new URL('src/index.ts', import.meta.url))
            : { 'predyx-ui-kit': fileURLToPath(new URL('src/index.ts', import.meta.url)), core: fileURLToPath(new URL('src/core.ts', import.meta.url)) },
        formats: [book ? 'iife' : 'es'],
        name: 'PredyxKit',
        fileName: (_format, name) => (book ? 'kit.iife.js' : bundle ? 'predyx-ui-kit.bundle.js' : `${name}.js`),
      },
      rollupOptions: {
        // The ES build leaves Lit to the partner's bundler; the bundle and book builds inline
        // everything for a plain script tag.
        external: bundle || book ? [] : [/^lit($|\/)/, /^@lit\//],
      },
    },
    test: {
      environment: 'happy-dom',
      include: ['test/**/*.test.ts'],
    },
  };
});
