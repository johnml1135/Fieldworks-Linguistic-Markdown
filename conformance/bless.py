"""Regenerate expected.html and expected-errors.json from the Pandoc reference implementation.
Review the diff by hand before committing: this writes what pandoc-fwmd does today.
Usage: .venv/bin/python conformance/bless.py [fixture-id ...]"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from impls import ROOT, pandoc_check, pandoc_html  # noqa: E402
from normalize import normalize  # noqa: E402

FIX = ROOT / "fixtures"
ids = sys.argv[1:] or sorted(p.name for p in FIX.iterdir() if p.is_dir())
for i in ids:
    inp = FIX / i / "input.md"
    (FIX / i / "expected.html").write_text(normalize(pandoc_html(inp)))
    diags = pandoc_check(inp)
    err = FIX / i / "expected-errors.json"
    if "-check-" in i:
        err.write_text(json.dumps(diags, indent=2) + "\n")
    elif diags:
        print("note: unexpected diagnostics in", i, diags)
