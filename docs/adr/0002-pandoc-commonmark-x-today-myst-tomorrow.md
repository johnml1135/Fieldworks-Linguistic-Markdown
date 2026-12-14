# 0002. Pandoc commonmark_x today, MyST tomorrow

Status: accepted (draft, 2026-12-14)

## Context

We need a syntax with spans carrying `lang`/`dir`, divs with attributes, front matter and tables, and a converter to HTML, DOCX, LaTeX and others. Candidates: Pandoc `commonmark_x`, Pandoc `markdown`, MyST (mystmd), Markdig, markdown-it plugins.

Evidence (cmx-eval, pandoc-eval, myst-spike, in `docs/fwmd-decisions.md`):

- `commonmark_x` reads 23 of 25 of Motif's current spec snippets to the same AST as Pandoc `markdown`. It loses only backslash escapes inside quoted attribute values and line blocks/table captions, which FWMD avoids (portable subset).
- Spans and divs with `lang`/`dir`: Pandoc, markdown-it (+attrs, +bracketed-spans) and markdown-it-py work. Markdig applies a span's attributes to the whole paragraph. mystmd has no spans and drops attributes on divs.
- Pandoc writers keep `lang`/`dir` in HTML, EPUB, DOCX and native; ODT and Typst keep the primary subtag only; JATS and ODT drop `dir`; LaTeX drops tags babel does not know (`seh` becomes bare text).

## Decision

1. Dialect: `commonmark_x-smart-emoji-alerts-tex_math_dollars-definition_lists-task_lists-implicit_header_references`.
2. Converter: Pandoc (native binary, or pandoc-wasm in a browser) plus one Lua filter, `filters/fwmd.lua`, which also checks (`-f ...+sourcepos -M fwmd-check=true`).
3. MyST is the long game. We will propose a MEP for `lang`/`dir` and Pandoc-style attributes. Progress is mystmd's pass rate on the shared fixtures (`fixtures/status.yaml`). No MyST plugin is written now.
4. Ownership split. Motif owns FieldWorks rich text to and from Markdown (Markdig plus its extension) and Markdown to FieldWorks HTML. Vern owns the editor GUI and keyboard switching; Paratext 10 Studio gets Vern's editor as an extension. FWMD owns the dialect, spec, fixtures, the Lua filter and the markdown-it plugin. FieldWorks back-mapping comes later.

## Why no MyST yet

mystmd cannot express a language span or a div's `lang`/`dir` today; a plugin would have to invent syntax or parse text itself, and that plugin would be a third implementation to keep in step. Upstream first (MEP), then adopt.

## Consequences

- Pandoc is a required tool for checking and for non-HTML output; the browser path needs pandoc-wasm (about 17 MB download).
- Pandoc writer gaps need upstream PRs (tracking/upstream.md); until then LaTeX falls back to the filter's font switch.
- Markdig-based readers (Motif) need their own extension; they are consumers of the spec, not targets of this repo.
