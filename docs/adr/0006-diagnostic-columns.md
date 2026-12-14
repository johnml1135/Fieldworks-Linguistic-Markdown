# 0006. Diagnostic columns

Status: accepted (draft, 2026-12-14)

## Context

Editors (Vern, VS Code, Paratext 10 Studio) underline a diagnostic. With only a line, a bad tag in a paragraph underlines the whole paragraph, and three bad tags on one line give three identical underlines. Vern asked for a column and an end column.

## Decision

Token-level diagnostics carry `column` and `endColumn`, 1-based, in UTF-16 code units, `endColumn` just past the token. The codes are `fwmd.lang.*`, `fwmd.ws.undeclared`, `fwmd.gloss.*`, `fwmd.ref.unknown` and `fwmd.link.bad-guid`; they point at the attribute value, the `.v`/`.a` token, or the gloss tier token that is wrong. Front matter and version rules stay line-only. Both checkers produce the same numbers, and the test runner compares them when a fixture gives them.

- `fwmd.lua` takes the position of each span, div, link and code block from Pandoc's `+sourcepos` and reads the file's lines for the attribute block, so it needs a file argument (no columns on standard input). Pandoc columns are code points with tab stops of 4; the filter converts them.
- `markdown-it-fwmd` has no token offsets. It matches tokens to the source text by order (the k-th span of a paragraph is the k-th well-formed `[...]{...}`), which is exact unless markdown-it and the text scan disagree about what a span is; then the diagnostic has no column. Same text twice on a line is decided by order of occurrence.

## Consequences

- A diagnostic's `line` is the line of the offending token. For a span over several lines it can differ from the line the span starts on.
- `column` is optional in the type: a checker may leave it out when it cannot find the token, and a client must still show the line.
- Adding a column to another code means adding it to the spec's list and to the fixtures of that code.
