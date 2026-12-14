# 0005. Writing-system resolution order

Status: accepted (draft, 2026-12-14); revised 2026-12-14 (owner round-2 decisions)

## Context

A language tag alone does not give a font, a direction or a keyboard. FieldWorks keeps these in LDML writing-system definitions; a Markdown file travelling alone must still render.

## Decision

Per property (name, font, direction, keyboard) the first match wins:

1. Front matter `writing-systems:`. It wins, by owner decision.
2. Project LDML (`writing-systems-dir:` or the Motif/FieldWorks project).
3. SIL langtags.json (script and region give direction).
4. Script defaults: direction from the Unicode script, font by script, no keyboard.

The checker reports a difference between front matter and project LDML as info only. Field names follow LDML / WritingSystemDefinition terms.

## Consequences

- Motif's export writes the front matter, so a file is self-contained.
- Draft status: `fwmd.lua` and `markdown-it-fwmd` implement steps 1 and 4: direction and font by script, from a small built-in table (Arab Scheherazade New, Hebr Ezra SIL, Ethi Abyssinica SIL, Deva Annapurna SIL, Latn and Cyrl Charis SIL; the `fonipa` variant Doulos SIL). There is no keyboard default.
- **Steps 2 (LDML) and 3 (langtags.json) are specified but not implemented.** Nothing reads `writing-systems-dir:`, so a language outside the built-in table has no known script, direction or font unless the front matter or the element says so.
- `dir` is written whenever the direction is known, `ltr` and `rtl` alike (owner decision, 2026-12-14).
- The front matter key names (`writing-systems`, `direction`, LDML-style) stay; Motif follows them (sillsdev/motif#1598).
- Tags are compared case-insensitively; the output keeps the case the author wrote.
- Front matter can go stale against the project; that is the price of a portable file, and the info diagnostic is the guard.
