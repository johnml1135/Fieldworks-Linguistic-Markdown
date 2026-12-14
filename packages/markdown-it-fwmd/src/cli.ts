#!/usr/bin/env node
// node dist/cli.js file.md          ->  HTML on stdout
// node dist/cli.js --check file.md  ->  diagnostics as JSON lines on stderr (as fwmd.lua check mode); exit 1 on an error
import { readFileSync } from 'node:fs';
import MarkdownIt from 'markdown-it';
import fwmd, { check } from './index';

const args = process.argv.slice(2);
const checking = args[0] === '--check';
const file = checking ? args[1] : args[0];
if (!file || (!checking && file.startsWith('-')) || args.length > (checking ? 2 : 1)) {
  process.stderr.write('usage: fwmd-html [--check] file.md\n');
  process.exit(2);
}
const src = readFileSync(file, 'utf8');
if (checking) {
  const diags = check(src);
  for (const d of diags) {
    process.stderr.write(JSON.stringify({ severity: d.severity, code: d.code, line: d.line, message: d.message }) + '\n');
  }
  process.exit(diags.some((d) => d.severity === 'error') ? 1 : 0);
} else {
  process.stdout.write(new MarkdownIt({ html: true }).use(fwmd).render(src));
}
