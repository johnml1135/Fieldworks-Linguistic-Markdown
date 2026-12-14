# FieldWorks Linguistic Markdown (FWMD)

Name files `*.fw.md` (any name works; `fwmd: 1` in the front matter is the real marker).

FWMD is a small dialect of Pandoc Markdown for linguistic analysis: text in any mix of languages, each span or block tagged with a BCP 47 `lang` that resolves to a writing system (font, direction, keyboard), plus interlinear glossed examples that are numbered and cross-referenced. A file is ordinary Markdown first, so it renders, edits and pastes in Motif, VS Code (Vern), Paratext 10 Studio, GitHub and journal pipelines; two checkers give line-numbered errors (one rule set, the same codes and severities): `fwmd.lua` for Pandoc and the Motif CLI, which is what an AI author writing grammar guides needs, and `markdown-it-fwmd` for editors. FieldWorks' data model gives the meaning, Motif refines it, Pandoc defines the syntax.

````markdown
---
fwmd: 1
vernacular: seh
analysis: en
---

The Sena verb [ndapalita]{.v} means "I bought (it)".

```{.gloss #ex-palit}
\tx-seh  ndapalita
\mb-seh  nda-  pa-   lit  -a
\ge-en   1SG-  PST-  buy  -FV
\ft-en   'I bought (it).'
```

See example [(1)](#ex-palit).
````

## Conformance levels

| Level | Adds |
|---|---|
| L0 | Plain CommonMark-readable text, portable subset |
| L1 | `lang`/`dir` spans and divs, `.v`/`.a`, writing-system resolution |
| L2 | `gloss` fences, alignment check, example numbering and references |
| L3 | FieldWorks references (`/objects/<guid>`, `/lexicon/..`, `/texts/..`) |

## Repo map

| Path | What |
|---|---|
| `spec/fwmd.md` | The spec, by level, each rule with its fixtures |
| `docs/adr/` | Decisions (0001 core, 0002 Pandoc/MyST, 0003 minimal code, 0004 gloss fence, 0005 resolution) |
| `docs/fwmd-decisions.md` | Owner decisions this draft came from |
| `fixtures/` | One folder per case: `input.md`, `expected.html`, optional `expected-errors.json`; `status.yaml` |
| `filters/fwmd.lua` | Pandoc Lua filter: render and check (Pandoc, Motif CLI) |
| `packages/markdown-it-fwmd/` | markdown-it plugin (TypeScript): render, `check()`, `resolveWritingSystem()`, and the `fwmd-html` CLI (editors) |
| `conformance/` | pytest runner over every fixture and implementation |
| `tracking/upstream.md` | Upstream issues and proposals |

## Status

Draft 0.1, unreleased. Implemented: L0-L2 in both implementations, L3 links (render and GUID check). Sub-examples (`.example` groups) are normative and implemented. Not yet: **LDML and langtags.json resolution (steps 2 and 3 of ADR 0005)**, so only front matter and a small built-in script table (direction, font) resolve writing systems; FieldWorks back-mapping. LaTeX output (gb4e, fontspec) is generated but **not compiled** in the tests. Both implementations render and check. mystmd cannot pass L1+ today (ADR 0002).

Licence: MIT, see `LICENSE`.

## Run the tests

Needs Pandoc 3.14, Node 22+, Python 3.

```sh
(cd packages/markdown-it-fwmd && npm install && npm test)   # builds, then node:test
python3 -m venv .venv && .venv/bin/pip install pytest pyyaml
PANDOC=/path/to/pandoc .venv/bin/pytest conformance   # PANDOC defaults to `pandoc`
```

`MYSTMD=<command that prints HTML for a file>` adds the mystmd column. After changing the filter on purpose, run `.venv/bin/python conformance/bless.py` and review the diff.

## Use it from an editor

```ts
import { check, parseFrontMatter, resolveWritingSystem } from 'markdown-it-fwmd';

// Diagnostics: { code, severity, message, line, endLine?, column?, endColumn? }. column/endColumn are 1-based UTF-16 units,
// given for token-level codes (see the spec). Lines are 1-based and count the front matter. Same codes, severities, lines and columns as fwmd.lua.
const diagnostics = check(documentText);           // check(text, { ignore: ['fwmd.ws.undeclared'] }) drops codes
for (const d of diagnostics) showMarker(d.line, d.severity, d.code, d.message);

// At the cursor: the writing system of the enclosing span, div or gloss tier.
// check() does not return the front matter; parseFrontMatter() does: { frontMatter, lines }.
const { frontMatter } = parseFrontMatter(documentText);
const ws = resolveWritingSystem('seh', frontMatter);
// { tag, name?, font?, direction?, keyboard? }: switch the font, text direction and keyboard to match.
```

Notes for editor authors:

- Call `check` on each change; it parses the whole document, in milliseconds for a chapter.
- Token-level diagnostics (`fwmd.lang.*`, `fwmd.ws.undeclared`, `fwmd.gloss.*`, `fwmd.ref.unknown`, `fwmd.link.bad-guid`) have `column` and `endColumn`: 1-based UTF-16 units on `line`, `endColumn` just past the token, so a VS Code range is `(line - 1, column - 1)` to `(line - 1, endColumn - 1)`. Front matter and version diagnostics are line-only, and `column` can be missing if the token cannot be found, so fall back to the whole line. `endLine` is given rarely (an empty `.example` group).
- `line` is the line of the offending token: for a span over several lines, the line of its attribute block.
- `resolveWritingSystem` takes a tag, not a class. The caller maps `.v` to the front matter's `vernacular` and `.a` to `analysis` before calling.
- An element's own `dir=` beats every resolution step, so apply it after the result.
- Resolution follows the spec order as far as it is implemented: front matter (step 1), the language's likely script from SIL langtags (step 3), then the built-in script defaults for direction and font (step 4). Step 2 (project LDML) is not implemented; supply those writing systems yourself. A property with no answer is left out, and `keyboard` comes only from front matter (`keyman:<id>` or `system:<layout>`; `keyboardRef` is the parsed form).
- Malformed attribute blocks such as `[d]{lang=q q}` are plain text in Pandoc and here, so they get no diagnostic and no writing system.
- `node packages/markdown-it-fwmd/dist/cjs/cli.js --check file.md` prints the diagnostics as JSON lines on stderr, as `fwmd.lua` does, and exits 1 on an error.

Render: `pandoc -f commonmark_x-smart-emoji-alerts-tex_math_dollars-definition_lists-task_lists-implicit_header_references -L filters/fwmd.lua -t html file.md`. Check: see the spec's "Check mode".
