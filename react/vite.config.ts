import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Tests run against the kit's source (../src) so both packages are checked together; the build
// leaves the kit, React and react-dom to the app's bundler.
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@predyxcom\/partner-ui-kit$/, replacement: here('../src/index.ts') },
      { find: /^@predyxcom\/partner-ui-kit\/core$/, replacement: here('../src/core.ts') },
      // the kit needs only the SDK's DisplayUnit in a browser (as in the kit's own config)
      { find: /^@predyxcom\/partner-sdk$/, replacement: here('../../partner-sdk/src/display-unit.ts') },
    ],
  },
  server: { fs: { allow: [here('..'), here('../../partner-sdk')] } },
  build: {
    target: 'es2022',
    sourcemap: true,
    lib: {
      entry: here('src/index.ts'),
      formats: ['es'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      external: [/^react($|\/)/, /^react-dom($|\/)/, /^@predyxcom\/partner-ui-kit($|\/)/],
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.{ts,tsx}'],
  },
});
