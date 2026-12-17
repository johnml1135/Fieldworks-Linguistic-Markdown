import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const testDir = dirname(fileURLToPath(import.meta.url));
export const pkgDir = resolve(testDir, '..');

/**
 * Compiles a TypeScript source module under `packages/vscode` in-memory via esbuild
 * so `node --test` can exercise pure modules without polluting `dist/`.
 */
export function loadTs(relPath) {
  const absPath = resolve(pkgDir, relPath);
  const res = buildSync({
    entryPoints: [absPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    packages: 'external',
    write: false,
  });
  const code = res.outputFiles[0].text;
  const mod = { exports: {} };
  const req = createRequire(absPath);
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, req, mod, absPath, dirname(absPath));
  return mod.exports;
}
