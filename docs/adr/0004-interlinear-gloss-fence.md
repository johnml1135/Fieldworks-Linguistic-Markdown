# 0004. Interlinear gloss: a fenced block with tier markers

Status: accepted (draft, 2026-12-14); revised 2026-12-14 with the owner's round-2 decisions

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

Tiers (owner decision, 2026-12-14) map to FlexText items:

| Marker | FlexText |
|---|---|
| `tx` | word `txt` |
| `mb` | morph `txt` |
| `ge` | `gls` |
| `ps` | morph `pos` (aligned to `mb`, like `ge`) |
| `lt` | `lit` |
| `ft` | phrase `ft` |
| `nt` | `note` |

A tier with no language suffix takes the default for its type: `tx` and `mb` the vernacular, the others the analysis language. It is an error only when the front matter has no such default.

Sub-examples (owner decision, 2026-12-14): a `::: {.example #id}` div groups gloss fences; the group has the number and its members are lettered `a`, `b`, ... Details are in spec R-L2-10.

Alignment follows Leipzig rule 2: morpheme and gloss counts match, counted by hyphens and spaces. Numbering is by the renderer; references are plain links `[(1)](#ex-palit)` that it renumbers. The block stays readable in any viewer and is one unit for an AI author to write.

## Rejected

- Option B: a `:::{.gloss}` div with one paragraph or hard-break line per tier and `lang` spans. Inline attributes on every word cost the author tokens and make alignment checks depend on span structure. Table cells cannot carry per-tier attributes in the portable subset.
- pandoc-ling syntax (line blocks `| a`, `[@id]` references): line blocks are not in `commonmark_x`; no tier languages; no validation; crash on mismatched counts; refs broken in HTML.
- ling-md `igl` fence: positional tiers with no language tags.

## Consequences

- Tier languages are checkable. A missing suffix takes the type's default and is an error only without one; an invalid tag is `fwmd.lang.invalid-tag` and renders with no `lang`.
- An invalid gloss takes no example number.
- Code blocks are not parsed for inline markup; glosses cannot contain spans. Per-word `lang` is not possible inside a tier.
