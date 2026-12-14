# FieldWorks Linguistic Markdown (FWMD)

FWMD is a small dialect of Pandoc Markdown for linguistic analysis: text in any mix of languages, each span or block tagged with a BCP 47 `lang` that resolves to a writing system (font, direction, keyboard), plus interlinear glossed examples that are numbered and cross-referenced. A file is ordinary Markdown first, so it renders, edits and pastes in Motif, VS Code (Vern), Paratext 10 Studio, GitHub and journal pipelines; a checker gives line-numbered errors, which is what an AI author writing grammar guides for the Motif CLI needs. FieldWorks' data model gives the meaning, Motif refines it, Pandoc defines the syntax.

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
| `filters/fwmd.lua` | Pandoc Lua filter: render and check |
| `packages/markdown-it-fwmd/` | markdown-it plugin (TypeScript) and `fwmd-html` CLI |
| `conformance/` | pytest runner over every fixture and implementation |
| `tracking/upstream.md` | Upstream issues and proposals |

## Status

Draft 0.1, unreleased. Implemented: L0-L2 in both implementations, L3 links (render and GUID check). Sub-examples (`.example` groups) are normative and implemented. Not yet: **LDML and langtags.json resolution (steps 2 and 3 of ADR 0005)**, so only front matter and a small built-in script table (direction, font) resolve writing systems; FieldWorks back-mapping. LaTeX output (gb4e, fontspec) is generated but **not compiled** in the tests. `markdown-it-fwmd` renders only; the checker is `fwmd.lua`. mystmd cannot pass L1+ today (ADR 0002).

Licence: not chosen. The package is `UNLICENSED` and `private` and the repo has no LICENSE until the owner decides.

## Run the tests

Needs Pandoc 3.14, Node 22+, Python 3.

```sh
(cd packages/markdown-it-fwmd && npm install && npx tsc)
python3 -m venv .venv && .venv/bin/pip install pytest pyyaml
PANDOC=/path/to/pandoc .venv/bin/pytest conformance   # PANDOC defaults to `pandoc`
```

`MYSTMD=<command that prints HTML for a file>` adds the mystmd column. After changing the filter on purpose, run `.venv/bin/python conformance/bless.py` and review the diff.

Render: `pandoc -f commonmark_x-smart-emoji-alerts-tex_math_dollars-definition_lists-task_lists-implicit_header_references -L filters/fwmd.lua -t html file.md`. Check: see the spec's "Check mode".
