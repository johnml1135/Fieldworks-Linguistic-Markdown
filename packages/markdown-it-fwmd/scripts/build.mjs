// Builds dist/esm (ES modules) and dist/cjs (CommonJS) with tsc, and marks each folder's module type.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
for (const kind of ['esm', 'cjs']) {
  execFileSync('npx', ['tsc', '-p', `tsconfig.${kind}.json`], { stdio: 'inherit' });
  mkdirSync(`dist/${kind}`, { recursive: true });
  writeFileSync(`dist/${kind}/package.json`, JSON.stringify({ type: kind === 'esm' ? 'module' : 'commonjs' }) + '\n');
}
