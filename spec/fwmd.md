# FWMD specification (draft 0.1)

FieldWorks Linguistic Markdown (FWMD) is Pandoc Markdown plus a few rules for language, writing systems and glossed examples. Pandoc defines the syntax; FieldWorks and Motif define the meaning. Rules are tagged `R-<level>-<n>`; each names the fixtures in `fixtures/` that exercise it. Diagnostic codes are `fwmd.*` and are printed by `filters/fwmd.lua` in check mode.

Words MUST, SHOULD and MAY are used in the usual way.

## L0. Plain Markdown

**Dialect.** Read with Pandoc format string

```
commonmark_x-smart-emoji-alerts-tex_math_dollars-definition_lists-task_lists-implicit_header_references
```

Extensions on: attributes, bracketed_spans, fenced_divs, pipe_tables, yaml_metadata_block, footnotes, raw_html, raw_attribute, superscript, subscript, strikeout.

**Portable subset.** To read the same in Pandoc, markdown-it and other parsers, an FWMD file:

- R-L0-1: uses bare attribute values only (no quotes, no escapes, no spaces) and no space before `{`. (`l1-span-lang`)
- R-L0-2: puts a blank line before and after every `:::` line. (`l1-div-lang-rtl`)
- R-L0-3: uses no line blocks, table captions, definition lists or implicit figures, and does not rely on smart punctuation or on spaces at span edges. (`l0-plain`)
- R-L0-4: puts table language on a wrapping div, plus spans inside cells. (`l1-table-lang`)

A file that uses none of the rest of this spec is L0 and reads as ordinary Markdown. Unknown viewers show FWMD constructs as literal text.

## L1. Language and writing systems

**Front matter.** YAML at the top of the file.

| Key | Meaning |
|---|---|
| `fwmd: 1` | Format version. Any other value is `fwmd.version.unsupported`. |
| `vernacular:` | BCP 47 tag that `.v` stands for. |
| `analysis:` | BCP 47 tag that `.a` stands for. |
| `writing-systems:` | Map from tag to `{name, font, keyboard, direction}`; `direction` is `ltr` or `rtl`. Names follow LDML / WritingSystemDefinition. |
| `writing-systems-dir:` | Directory of LDML files (resolution step 2). Not yet implemented. |

Unmarked text is in no declared language. The front matter is written by Motif's export; an AI author writes only `lang=`.

**Spans and divs.** `[text]{lang=seh}` and `::: {lang=ar dir=rtl}`. `lang` is a BCP 47 tag; `dir` is `ltr` or `rtl`.

- R-L1-1: `lang` on a span or div is kept in the output, with `dir` and the resolved font. (`l1-span-lang`, `l1-div-lang-rtl`, `l1-fm-font`)
- R-L1-2: A tag is a language of 2-3 letters or `x`, followed by subtags of 1-8 letters or digits. Anything else is `fwmd.lang.invalid-tag`. (`l1-check-bad-tag`)
- R-L1-3: `.v` and `.a` on a span or div mean the front matter's `vernacular` and `analysis`; the class is replaced by `lang`. (`l1-v-a-defaults`)
- R-L1-4: `.v` without `vernacular` is `fwmd.lang.no-vernacular`; `.a` without `analysis` is `fwmd.lang.no-analysis`. The element is left unchanged. (`l1-check-no-vernacular`)
- R-L1-5: `.v` or `.a` together with `lang=`, or `.v` with `.a`, is `fwmd.lang.duplicate`. (`l1-check-duplicate-lang`)
- R-L1-6: If `writing-systems` exists and a tag is neither listed nor the vernacular or analysis, the checker warns `fwmd.ws.undeclared`. (`l1-check-undeclared-ws`)
- `ws=` from earlier Motif drafts is not accepted and has no alias.

**Writing-system resolution.** For each of name, font, direction and keyboard, the first match wins: (1) front matter `writing-systems:`; (2) project LDML; (3) SIL langtags.json; (4) script defaults. A `dir` written on the element beats all of these.

- R-L1-7: Front matter wins over defaults. (`l1-resolution-front-matter-wins`, `l1-fm-font`)
- R-L1-8: With no front matter entry, direction comes from the script: an explicit script subtag (`und-Arab` is rtl, `ar-Latn` is ltr), else the language (`he`, `fa`, `ar`, ... are rtl). `dir` is written only when it is rtl or the front matter states it. (`l1-rtl-script-default`)
- R-L1-9: An explicit `dir=` on the element wins. (`l1-explicit-dir-wins`)
- R-L1-10: The font is written as `style="font-family: 'Name'"` in HTML; in LaTeX, tags babel does not know, or with a font, get a switch `{\fwmdswitch{tag} ...}` that the filter defines with fontspec. (`l1-fm-font`, LaTeX smoke test)
- A difference between front matter and LDML is reported as info, never an error. Steps 2 and 3 are not implemented in this draft.

## L2. Glossed examples

A fenced code block with class `gloss` and an optional `#id`. Each line is a tier: a backslash, a two-letter marker, `-` and a BCP 47 tag, whitespace, then the text.

````
```{.gloss #ex-palit}
\tx-seh  ndapalita
\mb-seh  nda-  pa-   lit  -a
\ge-en   1SG-  PST-  buy  -FV
\ft-en   'I bought (it).'
```
````

Tier marker: `^\\(tx|mb|ge|ft|lt|nt)(-<BCP 47>)?[ \t]+(.*)$`. Markers map to FlexText items: `tx` word text, `mb` morph text, `ge` morph gloss, `ft` free translation, `lt` literal translation, `nt` note.

- R-L2-1: `tx` is required; `tx`, `mb`, `ge` appear at most once; `ft`, `lt`, `nt` may repeat with different tags. Blank lines are ignored. (`l2-gloss-basic`, `l2-gloss-no-morphemes`)
- R-L2-2: A line that does not start with a marker is `fwmd.gloss.bad-line`; an unknown marker is `fwmd.gloss.unknown-tier`; a repeated tier is `fwmd.gloss.duplicate-tier`; no `tx` is `fwmd.gloss.missing-tx`; `mb` without `ge` (or the reverse) is `fwmd.gloss.missing-tier`. (`l2-check-gloss-bad-line`)
- R-L2-3: A tier without a tag is `fwmd.gloss.missing-lang`; it still renders, using the vernacular for `tx`/`mb` and the analysis for the others. (`l2-check-gloss-missing-lang`)
- R-L2-4: Alignment (Leipzig rule 2). Split `mb` and `ge` on whitespace. A token ending in `-` or `=`, or followed by a token starting with one, joins the same word; inside a token `-` and `=` separate morphemes, so `nda-pa-lit-a` and `nda- pa- lit -a` mean the same. The number of words in `tx`, `mb` and `ge` must be equal, and each word's morpheme counts in `mb` and `ge` must match. Otherwise `fwmd.gloss.misaligned`, reported on the offending line. (`l2-gloss-multiword`, `l2-check-gloss-misaligned`)
- R-L2-5: A structurally invalid gloss renders as `<pre class="gloss-invalid">` with its text. (`l2-check-gloss-misaligned`)
- R-L2-6: Rendering: one table per example, one column per morpheme; `tx` cells span their word's morphemes; `ft`, `lt`, `nt` span all columns; every cell has the tier's `lang`, `dir` and font. Right-to-left tiers are marked `dir="rtl"`. (`l2-gloss-basic`, `l2-gloss-rtl`, `l2-gloss-fm-font`)
- R-L2-7: Numbering. Every gloss block, in document order, is numbered from 1 and shown as `(n)`. An `id` is unique (`fwmd.gloss.duplicate-id`, `l2-check-duplicate-id`).
- R-L2-8: A link `[(n)](#id)` to a gloss id has its text replaced by the current number; the written text is free. A `(n)`-shaped link to an unknown id is `fwmd.ref.unknown`. (`l2-gloss-two-examples-ref`, `l2-check-ref-unknown`)
- R-L2-9: LaTeX output is a gb4e `exe` environment with `\gll` and `\trans`; references become `\ref{id}`. (LaTeX smoke test)

**Sub-examples (PROPOSED, not implemented).** A div with class `example` and an id groups gloss fences; its number is `n` and its members are lettered `na`, `nb`, ... in order. Members keep their own ids, and `[(2b)](#ex-member)` is renumbered to the letter form. Pandoc-ling's `a.` labels are not used. Open: whether a bare gloss inside such a div is allowed without an id.

## L3. FieldWorks references

Ported from Motif's FieldWorks Markdown spec (`textediting/docs/formats/fieldworks-markdown.md`), which stays the authority. Every reference to a FieldWorks object is a Markdown link to the object's project path with `guid=`. The GUID is the identity; the path is a hint refreshed on write.

```
See [palit](/lexicon/palit(2)){.name guid=7d2c9a10-3e4f-4a5b-8c6d-7e8f9a0b1c2d}.
```

- R-L3-1: Top folders are `lexicon`, `texts`, `grammar`, `notebook`, `lists`, `reversals`, `objects` and `files`. A homograph number is in parentheses (`palit(2)`); siblings with one name get eight GUID digits. (`l3-link-path`)
- R-L3-2: `/objects/<guid>` addresses any object by identity. `.name` says the link text follows the target's name. A glossed example elsewhere is a link to a text segment with class `.example` and `guid=`. (`l3-link-object-alias`)
- R-L3-3: A `guid=` value, and the tail of an `/objects/` path, must be a GUID, else `fwmd.link.bad-guid`. (`l3-check-bad-guid`)
- R-L3-4: In HTML, attributes that are not HTML5 are written with a `data-` prefix (`guid` becomes `data-guid`), as Pandoc does. (`l3-link-path`)
- Not specified here: the five link forms (root path, file-relative, `silfw://`, `motif://`, alias), stored `url=`, tools, fragments, and queries. They stay in Motif's spec until a second consumer needs them.

## Check mode

`pandoc -f <dialect>+sourcepos -L filters/fwmd.lua -M fwmd-check=true -t native -o /dev/null file.md` writes one JSON object per line to stderr, `{"severity","code","line","message"}`, sorted by line, and exits 1 if any has severity `error`. Severities: `error`, `warning`, `info`. Lines are 1-based lines of the file, front matter included.

## Conformance

A processor at level Ln passes every fixture of levels L0..Ln. `fixtures/status.yaml` lists each fixture against each implementation as `pass`, `xfail` or `untested`. Fixture ids start with their level; ids containing `-check-` have `expected-errors.json`.
