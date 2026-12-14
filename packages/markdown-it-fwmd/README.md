# markdown-it-fwmd

A [markdown-it](https://github.com/markdown-it/markdown-it) plugin for FieldWorks Linguistic Markdown (FWMD): interlinear glosses, writing-system spans and divs, and front matter, on top of markdown-it-attrs and markdown-it-bracketed-spans.

## Install

```sh
npm install markdown-it-fwmd
```

## Usage

```ts
import MarkdownIt from 'markdown-it';
import fwmd, { check, parseFrontMatter, resolveWritingSystem } from 'markdown-it-fwmd';

const md = new MarkdownIt().use(fwmd);
const html = md.render(documentText);

// Diagnostics for a document: { code, severity, message, line, endLine?, column? }.
// Lines are 1-based and count the front matter. Same codes, severities and lines as fwmd.lua.
const diagnostics = check(documentText);           // check(text, { ignore: ['fwmd.ws.undeclared'] }) drops codes
for (const d of diagnostics) showMarker(d.line, d.severity, d.code, d.message);

// At the cursor: the writing system of the enclosing span, div or gloss tier.
// check() does not return the front matter; parseFrontMatter() does: { frontMatter, lines }.
const { frontMatter } = parseFrontMatter(documentText);
const ws = resolveWritingSystem('seh', frontMatter);
// { tag, name?, font?, direction?, keyboard? }: switch the font, text direction and keyboard to match.
```

The command-line tool `fwmd-html` (also installed as `fwmd-it`) renders HTML on stdout; `fwmd-html --check file.md` prints the diagnostics as JSON lines on stderr and exits 1 on an error.

## Specification

The FWMD rules are in [spec/fwmd.md](https://github.com/johnml1135/Fieldworks-Linguistic-Markdown/blob/main/spec/fwmd.md).

## Limitations

- Diagnostics are line-level. `column` is never given today. `endLine` is given rarely, so underline the whole line.
