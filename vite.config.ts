import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The SDK's main entry pulls in node:crypto (request signing). The browser only needs the
// DisplayUnit class, which is dependency-free, so the bare specifier is pointed at that file.
// Type imports from '@predyx/partner-sdk' are erased and still check against the full SDK.
const sdkDisplayUnit = fileURLToPath(new URL('../partner-sdk/src/display-unit.ts', import.meta.url));
const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const sdkRoot = fileURLToPath(new URL('../partner-sdk', import.meta.url));

export default defineConfig(({ mode }) => {
  const bundle = mode === 'bundle';
  return {
    resolve: { alias: [{ find: /^@predyx\/partner-sdk$/, replacement: sdkDisplayUnit }] },
    server: { fs: { allow: [projectRoot, sdkRoot] } },
    build: {
      target: 'es2022',
      emptyOutDir: !bundle,
      sourcemap: true,
      lib: {
        entry: fileURLToPath(new URL('src/index.ts', import.meta.url)),
        formats: ['es'],
        fileName: () => (bundle ? 'predyx-ui-kit.bundle.js' : 'predyx-ui-kit.js'),
      },
      rollupOptions: {
        // The ES build leaves Lit to the partner's bundler; the bundle build inlines everything
        // for a plain <script type="module"> tag.
        external: bundle ? [] : [/^lit($|\/)/, /^@lit\//],
      },
    },
    test: {
      environment: 'happy-dom',
      include: ['test/**/*.test.ts'],
    },
  };
});
