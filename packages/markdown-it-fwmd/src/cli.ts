#!/usr/bin/env node
// node dist/cli.js file.md  ->  HTML on stdout
import { readFileSync } from 'node:fs';
import MarkdownIt from 'markdown-it';
import fwmd from './index';

const file = process.argv[2];
if (!file) {
  process.stderr.write('usage: flmd-html file.md\n'.replace('flmd', 'fwmd'));
  process.exit(2);
}
const md = new MarkdownIt({ html: true }).use(fwmd);
process.stdout.write(md.render(readFileSync(file, 'utf8')));
