# PORTING: vern's Grammar Guide work, parked

This branch (`vern-guide-editor`) holds all of the Grammar Guide / live `.fw.md` editor work that lived in
[johnml1135/vern](https://github.com/johnml1135/vern), copied out so vern can delete it. It is **parked**: nothing here is
wired into a working extension, and no code was improved on the way. Full history stays in vern.

**Source:** vern `guide-export` branch, commit `cd6691e7135f03b103ef122d141de6f8230a1c13` = vern `origin/main`
`7ea1a30d` merged with `origin/live-ws-319` (#477, `d782b8fc`). Diff any file against that commit in vern; names and
relative layout are unchanged.

## What is here

| Path | What |
|---|---|
| `packages/fwmd` | Host-agnostic parser, document model, writer, FWMD checks, interlinear check, Guide template/export, with tests, conformance fixtures and vendored FWMD standard fixtures. Whole. |
| `packages/fwmd-live` | CodeMirror 6 live editor (host-agnostic: no `vscode`, no `node:*`), its message protocol, pickers, harness. Whole. |
| `packages/ui` | **Guide parts only**: `GuideView*`, `guide-*`, `sampleGuide.ts`, and what they import (`host`, `protocol`, `rpc`, `interlinear`, `multistr`, `status`, `reasons`, `sample`, `ws-text`). No `index.ts`, `primitives/`, SearchView, AnalysisPanel, RootFinder (left in vern). `package.json` lost its `.` export for that reason. |
| `packages/fieldworks` | Whole (reads `.fwdata`; `project-index.ts` `guide()` at line 628 is the Guide reader; `test/guide.test.ts` + `test/fixtures/guide`). It was not split, to avoid editing code. |
| `packages/engine` | **Not a copy.** A type-only extract (`types.ts`, `config/types.ts`, `config/vernacular.ts`, `internal/util.ts`, `keyboard/types.ts`, `roots/types.ts`, `search/run-line.ts` verbatim; `test/run-line.test.ts` runs as vitest project `engine-run-line`) plus `src/search-stub.ts`, which stands in for the engine's search types (`WorkspaceOutcome` is opaque there). It exists only so `packages/ui` type-checks. It is the PanGloss seam, see below. |
| `packages/vscode` | The Guide / fwmd / live part of the VS Code extension: `src/features/guide*.ts`, `fwmd-*.ts`, root `src/fwmd-*`, `guide-*` and `*-live` tests, `open-documents*.ts`, `shown-documents*.ts`, `webview-panel.ts`, `picture-path*`, `webview/guide.tsx`, `webview/fwmd-editor.ts`, `vite.guide/fwmd.config.ts`, `syntaxes/fwmd.tmLanguage.json`, `language-configuration.json`, `test/suite`, `test/integration` Guide/live tests, fixtures. `extracts/` holds the `package.json` contributions (commands, menus, keybindings, settings, languages, grammars, views, customEditors) and the `extension.ts` wiring blocks, each with its line range. |
| `scripts/` | `vendor-fwmd-fixtures.sh`, `vendor-fwmd-standard-fixtures.sh`, `readme-shots.guide.json` (the Guide shot). |
| `docs/design/guide*.md`, `docs/walkthroughs/*` | Design notes and the Guide / live walkthroughs with their pictures (`docs/walkthroughs/img`), `docs/images/guide.png`. |
| `docs/extracts/decisions-guide.md` | Guide and live-editor decisions (O2, O6, L12-L14, O59, L25-L29) from vern's `docs/design/decisions.md`. |
| `docs/proposals/keyboard-switching.md` | The #319 keyboard-switching proposal (checked: no private paths). |

`packages/markdown-it-fwmd` (existing) is unchanged. The copied `packages/ui` depends on the published `markdown-it-fwmd@0.2.0`.

## What builds and passes today

From the repo root (`npm install` once; Node 24):

```
npx tsc -b            # engine (type extract), fieldworks, fwmd, fwmd/test, fwmd-live, ui: clean
npx vitest run        # projects: fieldworks, fwmd, fwmd-live, ui
```

Last run: `tsc -b` clean; vitest 32 of 33 runnable test files, 1137 tests passed, 134 skipped (4 files gated on a local Pandoc,
the Motif oracle binary, a real Guide, a live `.fwdata`). Under heavy machine load one 5 s timeout in
`fwmd-live/src/sync.test.ts` fired; it passes alone (see vern #306, a known flake). The existing
`packages/markdown-it-fwmd` tests and the Python conformance tests are separate and untouched (`cd packages/markdown-it-fwmd && npm ci && npm test`; `pytest`).

## What does not

- `packages/engine/test/live/fwmd-lang.test.ts` (copied unchanged) needs the real engine (`../segmenter.ts`, live serve) and is left out of the build and of vitest.
- `packages/vscode/src/{features/grammar.test.ts,webview-bundles.test.ts}` and `test/suite/{shown.test.ts,walkthrough.test.ts,webview-driver.ts}` are mixed vern suites, copied unchanged for the deleter's sake; they are part of the non-compiling vscode part.

- **`packages/vscode` does not compile and is not in `tsconfig.json` or `vitest.config.ts`.** It imports `@vern/engine`
  (the real one), `@vern/extract`, and vern files that were not copied (project session, grammar catalog, spell and
  search controllers, `html.ts`, `hover-text.ts`, `root-finder-controller.ts`, `analysis-controller.ts`, ...).
  Its tests (`src/**/*.test.ts`, `test/suite`, `test/integration`) were not run here.
- The `packages/ui` copy keeps `protocol.ts` whole, which includes the search, analysis and root-finder messages.
- `packages/fwmd-live/harness` (esbuild / playwright measuring scripts) were not run.
- `packages/engine` is a stub; nothing that calls a real engine works.

## Seams to replace (file:line at the source sha)

1. **PanGlossEngine / pool / session.** Real engine type imports: `vscode/src/features/guide-checks.ts:3,64`
   (`loadedEngine(project)`: `analyze` only), `guide-queries.ts:2,14` (`searchFilesRouted` over `PanGlossEngine.screen`),
   `guide-run.ts:3` (`queryOfRunLine`), `guide.ts:6` (`SEARCHABLE_EXTENSIONS`), `fwmd-editor.ts:7` and
   `fwmd-pickers.ts:3` (`WordAnalysis`), and `packages/ui/src/{protocol,host,interlinear,sample,status}.ts` (types).
   The wiring that hands the Guide an engine is in `extracts/extension.guide-wiring.ts.txt` (`extension.ts:939-970`:
   `grammars`, `queries`, `startEngine`, `loadedEngine`, `ensureEngine`).
2. **OpenDocuments.** `vscode/src/open-documents.ts:260` (class), `open-documents-adapter.ts:15`
   (`connectOpenDocuments`), `shown-documents.ts`, `features/shown-documents.ts`; `extension.ts:935-971`. The Guide is its only
   consumer today (#454, #468).
3. **Config.** `fwmd-editor.ts:66` (`vern.vernacular` colours), `guide-working-copy-commands.ts:26`
   (`vern.guide.workingCopyFolder`), and the `vern.*` settings in `extracts/package.json.guide-contributions.json`. All keys
   are `vern.*`; a new extension needs its own namespace.
4. **RPC.** `packages/ui/src/rpc.ts:11,44` (`createRpcClient`, `createRpcServer`), `packages/ui/src/protocol.ts` (the
   typed host/web messages), `webview/guide.tsx`, `webview/fwmd-editor.ts:16,30` (`acquireVsCodeApi`),
   `features/guide.ts:545,632` and `features/fwmd-editor.ts:347,434,594` (`postMessage`), and the
   `packages/fwmd-live/src/protocol.ts` + `host.ts` `DocumentPort` (host-agnostic, keep).
5. **Project index / `.fwdata`.** `extension.ts` `session.index`; `packages/fieldworks` `ProjectIndex` is copied whole, the
   session that opens projects is not.

## Open owner decision: features that ask PanGloss

The FWMD extension has no PanGloss. These Guide features call it, so Vern or Motif may have to supply them (or they go):

- **Interlinear checks** in a Guide: `guide-checks.ts` -> `checkInterlinears` against the loaded engine's `analyze`.
- **motif-query results**: `guide-queries.ts` / `guide-run.ts` run a block's `run:` line over workspace files with the engine.
- **Morpheme and gloss pickers**: `fwmd-pickers.ts`, `fwmd-editor.ts:268` (`deps.analyze`) and the `vern.fwmd.pick.*` commands.

## Size target

1 MB is sound as the Guide size limit (owner, 2026-12-16; it is this repo's question). The code was exercised to 5 MB in
vern (`packages/fwmd-live/harness/measure-large.mjs`, `test/integration/live-large.test.ts`, `docs/walkthroughs/live-guide-large.md`;
#442 was still open about the host blocking 250-350 ms on a 5 MB Guide).

## Open vern issues about the Guide at the source sha

#237 Epic: Obsidian-style inline preview and editing of FieldWorks Markdown; #243 The sample grammar's Guide opens as plain
text; #265 Make the live editor the default for `.fw.md`; #263 Live editor structured edits without markup; #306 Live editor
round-trip test flake; #314 Epic: adopt the FWMD standard; #318 FWMD D: conformance in CI and markdown-it-fwmd in the preview;
#319 FWMD E: live editor syntax tree and keyboard switching on resolved writing systems; #320 FWMD F: docs, walkthroughs,
AGENTS.md and the sample Guide; #396 a picked morpheme gloss does not record its lexicon sense; #433 Large Guide read: start
after the idle pause, cancel superseded reads; #439 Live page push timer on a 1 s tick; #442 5 MB Guide host still blocks;
#465 Guide preview: pass the project's writing systems to `renderGuideBlocks`; #466 Live Guide editor: draw glosses and
languages with markdown-it-fwmd; #467 FWMD reader gaps against the standard's fixtures; #475 Guide preview: what the
attribute allow-list drops; #477 (the live-ws-319 PR, included here); #480 live-job launches end "1 failing".

## Older Guide work left on vern branches

Not copied here. None of it was finished.

- `fwmd-proto-a` (on GitHub): a first trial of showing a Guide formatted inside VS Code's own text editor, instead of in a web page.
- `throttle-flag-439` (on GitHub): one test setting, `--disable-background-timer-throttling`. It stopped the typing tests from being slow in some runs; apply it if those tests run here.
- Only in the WSL vern clone: `fwmd-before` (a small Guide export fixture), `page-timers-439` (the trial behind that setting) and `red/large-guide-status-381` (first tests for the "Checking this large Guide" message).
