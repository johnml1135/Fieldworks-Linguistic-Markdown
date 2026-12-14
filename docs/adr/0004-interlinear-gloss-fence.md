# 0004. Interlinear gloss: a fenced block with tier markers

Status: accepted (draft, 2026-12-14); sub-examples PROPOSED

## Context

Interlinear glossed text needs per-tier languages, morpheme-level alignment, numbering and cross-references, and must map to FlexText items (word txt, morph txt, gls, phrase ft). Plain viewers should still show readable lines.

## Decision

Option A: a fenced code block with class `gloss`, an optional `#id`, and Toolbox/Scription-style tier markers, each with a BCP 47 suffix:

````
```{.gloss #ex-palit}
\tx-seh  ndapalita
\mb-seh  nda-  pa-   lit  -a
\ge-en   1SG-  PST-  buy  -FV
\ft-en   'I bought (it).'
```
````

Alignment follows Leipzig rule 2: morpheme and gloss counts match, counted by hyphens and spaces. Numbering is by the renderer; references are plain links `[(1)](#ex-palit)` that it renumbers. The block stays readable in any viewer and is one unit for an AI author to write.

## Rejected

- Option B: a `:::{.gloss}` div with one paragraph or hard-break line per tier and `lang` spans. Inline attributes on every word cost the author tokens and make alignment checks depend on span structure. Table cells cannot carry per-tier attributes in the portable subset.
- pandoc-ling syntax (line blocks `| a`, `[@id]` references): line blocks are not in `commonmark_x`; no tier languages; no validation; crash on mismatched counts; refs broken in HTML.
- ling-md `igl` fence: positional tiers with no language tags.

## Consequences

- Tier languages are explicit and checkable. A missing suffix is an error; the renderer falls back to the vernacular (tx, mb) or analysis (ge, ft, lt, nt).
- Code blocks are not parsed for inline markup; glosses cannot contain spans. Per-word `lang` is not possible inside a tier.
