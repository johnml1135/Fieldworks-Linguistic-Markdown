import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
};

const withTests = process.argv.includes('--tests');

await Promise.all([
  build({
    ...common,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.cjs',
    external: ['vscode'],
  }),
  build({
    ...common,
    entryPoints: ['src/check-worker.ts'],
    outfile: 'dist/check-worker.cjs',
  }),
  build({
    entryPoints: ['src/webview/main.ts'],
    outfile: 'dist/webview.js',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    sourcemap: true,
  }),
  ...(withTests
    ? [
        build({
          ...common,
          entryPoints: ['test/electron/smoke.test.ts'],
          outfile: 'dist/test/smoke.test.cjs',
          external: ['vscode', 'mocha'],
        }),
      ]
    : []),
]);
