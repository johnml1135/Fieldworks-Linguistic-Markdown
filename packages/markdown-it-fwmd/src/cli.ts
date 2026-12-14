#!/usr/bin/env node
// node dist/cjs/cli.js file.md          ->  HTML on stdout (markdown-it html: false: raw HTML is escaped)
// node dist/cjs/cli.js --html file.md   ->  the same with html: true (raw HTML passes through; trusted input only)
// node dist/cjs/cli.js --check file.md  ->  diagnostics as JSON lines on stderr (as fwmd.lua check mode); exit 1 on an error
import { readFileSync } from 'node:fs';
import MarkdownIt from 'markdown-it';
import fwmd, { check } from './index.js';

const args = process.argv.slice(2);
const flag = args[0] === '--check' || args[0] === '--html' ? args[0] : undefined;
const file = flag ? args[1] : args[0];
if (!file || (!flag && file.startsWith('-')) || args.length > (flag ? 2 : 1)) {
  process.stderr.write('usage: fwmd-html [--check | --html] file.md\n');
  process.exit(2);
}
const src = readFileSync(file, 'utf8');
if (flag === '--check') {
  const diags = check(src);
  for (const d of diags) {
    const { severity, code, line, column, endColumn, message } = d;
    process.stderr.write(JSON.stringify({ severity, code, line, column, endColumn, message }) + '\n');
  }
  process.exit(diags.some((d) => d.severity === 'error') ? 1 : 0);
} else {
  process.stdout.write(new MarkdownIt({ html: flag === '--html' }).use(fwmd).render(src));
}
