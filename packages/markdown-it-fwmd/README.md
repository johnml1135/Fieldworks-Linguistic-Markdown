# markdown-it-fwmd

A [markdown-it](https://github.com/markdown-it/markdown-it) plugin for FieldWorks Linguistic Markdown (FWMD): interlinear glosses, writing-system spans and divs, and front matter, on top of markdown-it-attrs and markdown-it-bracketed-spans.

## Install

```sh
npm install markdown-it-fwmd markdown-it
```

markdown-it is a peer dependency: the plugin uses the copy your project already has. The package ships ES modules and CommonJS, with types, behind an `exports` map:

| Import | Contains | markdown-it needed |
|---|---|---|
| `markdown-it-fwmd` | the plugin, `check`, `resolveWritingSystem`, `parseFrontMatter` | yes |
| `markdown-it-fwmd/check` | `check()` | yes |
| `markdown-it-fwmd/ws` | `resolveWritingSystem`, `parseFrontMatter` | no (a few KB: use it in a webview or editor that only needs fonts and direction) |

The package is marked `"sideEffects": false`, so a bundler drops what you do not import.

## Usage

```ts
import MarkdownIt from 'markdown-it';
import fwmd, { check, parseFrontMatter, resolveWritingSystem } from 'markdown-it-fwmd';

// html: false (the default) escapes raw HTML in a document. Keep it that way for untrusted text.
const md = new MarkdownIt({ html: false }).use(fwmd);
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

The command-line tool `fwmd-html` renders HTML on stdout with markdown-it `html: false` (`fwmd-html --html file.md` turns raw HTML on); `fwmd-html --check file.md` prints the diagnostics as JSON lines on stderr and exits 1 on an error.

## Specification

The FWMD rules are in [spec/fwmd.md](https://github.com/johnml1135/Fieldworks-Linguistic-Markdown/blob/main/spec/fwmd.md).

## Limitations

- Diagnostics are line-level. `column` is never given today. `endLine` is given rarely, so underline the whole line.
