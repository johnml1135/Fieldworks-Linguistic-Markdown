# FieldWorks Markdown for VS Code

Standalone VS Code extension (`johnml1135.fwmd`) for viewing and editing **FieldWorks Markdown** (`.fw.md` / `fwmd: 1`) files alongside companion extensions such as Vern and Motif.

## Features

- **Native Markdown preview:** Renders dual fonts on one line, RTL/BiDi isolation, aligned interlinear `{.gloss}` tables, example numbering, and cross-references inside VS Code’s built-in Markdown preview (strictly gated on `fwmd: 1` front matter so ordinary `.md` files are untouched).
- **WYSIWYG live editor (`fwmd.liveEditor`):** Optional ProseMirror custom editor (*Reopen With → FieldWorks Markdown Editor* or **FieldWorks Markdown: Open in Live Editor**) with per-block verbatim round-trip, dual-font spans, FieldWorks FLEx-style wrapping interlinear gloss editing, collapsible YAML front matter, and source-mapped diagnostics/hover/quick fixes.
- **Off-thread diagnostics:** Reports all `fwmd.*` errors and warnings via a worker thread without blocking the editor.
- **Syntax highlighting:** TextMate grammar injection into `text.html.markdown` (keeps `.fw.md` as `markdown` so Vern’s spell check, hover, search, and Words continue working natively).
- **Zero required dependencies:** Exposes `FwmdApi` (`apiVersion: 1`) so Vern, Motif, or other extensions can optionally register writing-system overrides, pickers, and custom fenced-block renderers.
