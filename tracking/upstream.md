# Upstream tracking

State as of 2026-12-14. "Not filed" means we have not opened it.

| Item | Where | State |
|---|---|---|
| MEP: `lang`/`dir` on spans and divs, Pandoc-style attributes | MyST enhancement proposals (jupyter-book/mystmd discussions) | Not filed. Progress = mystmd pass rate in `fixtures/status.yaml`. |
| mystmd: attributes on directives/roles | [mystmd #314](https://github.com/jupyter-book/mystmd/issues/314) | Open; related, to be linked from the MEP. |
| mystmd: language attribute handling | [mystmd #1879](https://github.com/jupyter-book/mystmd/issues/1879) | Open; related, to be linked from the MEP. |
| mystmd-lsp plugin-provider idea (lets a project register a checker) | mystmd-lsp | Idea only; assessed in mystmd-lsp-assess, nothing filed. |
| Home for a MyST plugin if one is ever needed | myst-contrib / myst-plugins | Not requested. No plugin is written (ADR 0003). |
| Pandoc LaTeX writer drops `lang` tags babel does not know (`seh` becomes bare text, no warning) | pandoc/pandoc | Not filed. `fwmd.lua` works around it with `\fwmdswitch`. |
| Pandoc ODT and Typst writers keep only the primary subtag (`seh-fonipa-x-etic` becomes `seh`; `qaa-x-foo` becomes `qaa`) | pandoc/pandoc | Not filed. |
| Pandoc JATS and ODT writers drop `dir` | pandoc/pandoc | Not filed. |
| markdown-it fenced-divs plugin does not read `{.class}` (class becomes `{.gloss`) | @arothuis/markdown-it-fenced-divs | Not filed. We parse divs ourselves. |
| pandoc-ling crash when source words exceed gloss words (`pandoc-ling.lua:736`) | cysouw/pandoc-ling | Not filed. |
| pandoc-ling strips source spans when `formatGloss=true` | cysouw/pandoc-ling | Not filed. |
| Paratext 10: does the clipboard keep Markdown or HTML `lang`? | Paratext 10 Studio | Unknown; needs a test with Vern. |

Sources: the evidence reports named at the end of `docs/fwmd-decisions.md` (pandoc-eval, cmx-eval, myst-spike, parsers-igt-survey).
