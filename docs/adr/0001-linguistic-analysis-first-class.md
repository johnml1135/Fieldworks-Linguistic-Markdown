# 0001. Linguistic analysis is a first-class citizen in Markdown

Status: accepted (draft, 2026-12-14)

## Context

Grammar guides and analyses mix languages in one paragraph. Each language has its own writing system: a BCP 47 tag, a font, a direction and often a Keyman keyboard. Analyses also need interlinear glossed examples. The first customer is an AI agent that writes grammar guides for the Motif CLI. The files must also be read, edited and pasted in Motif, VS Code (Vern), Paratext 10 Studio, GitHub and journal pipelines. A parser must be able to check them.

Plain Markdown has no language tag, no direction and no gloss. Ad-hoc fixes (HTML spans, code blocks of aligned text) render in one place and break in the next.

## Decision

FieldWorks Linguistic Markdown (FWMD) is a small, checkable dialect of Pandoc Markdown for linguistic analysis. It defines language-tagged spans and divs, writing-system resolution, and a gloss fence. FieldWorks' data model gives the meaning; Motif refines it; Pandoc defines the syntax. Every file is plain Markdown first (level L0) and degrades to readable text where FWMD is unknown.

Levels: L0 plain CommonMark; L1 language spans and divs with writing systems; L2 glossed examples and numbering; L3 FieldWorks references and queries.

## Consequences

- AI authors write only `lang=` and the gloss fence; Motif's export fills in the front matter.
- One syntax reference (Pandoc) and one set of test cases for every implementation.
- We own a spec, a checker and two renderers, and nothing else (ADR 0003).
