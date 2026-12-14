# 0005. Writing-system resolution order

Status: accepted (draft, 2026-12-14)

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
- Draft status: `fwmd.lua` and `markdown-it-fwmd` implement steps 1 and 4 (direction only). Steps 2 and 3 are specified, not yet implemented.
- Front matter can go stale against the project; that is the price of a portable file, and the info diagnostic is the guard.
