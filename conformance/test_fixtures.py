import json
import os
from pathlib import Path

import pytest
import yaml

from impls import IMPLS, pandoc_check
from normalize import normalize

FIX = Path(__file__).resolve().parent.parent / "fixtures"
STATUS = yaml.safe_load((FIX / "status.yaml").read_text())
IDS = sorted(p.name for p in FIX.iterdir() if p.is_dir())


def status_of(case, impl):
    return STATUS.get(case, {}).get(impl, "pass")


def test_status_lists_every_fixture():
    assert sorted(STATUS) == IDS


@pytest.mark.parametrize("impl", sorted(IMPLS))
@pytest.mark.parametrize("case", IDS)
def test_render(case, impl):
    if impl == "mystmd" and not os.environ.get("MYSTMD"):
        pytest.skip("set MYSTMD to a command that renders a file to HTML")
    st = status_of(case, impl)
    if st == "untested":
        pytest.skip("not yet evaluated")
    inp = FIX / case / "input.md"
    expected = (FIX / case / "expected.html").read_text()
    actual = normalize(IMPLS[impl](inp))
    if st == "xfail":
        assert actual != expected, "xfail case now passes: update fixtures/status.yaml"
        pytest.xfail("known gap")
    assert actual == expected


@pytest.mark.parametrize("case", [c for c in IDS if (FIX / c / "expected-errors.json").exists()])
def test_check(case):
    expected = json.loads((FIX / case / "expected-errors.json").read_text())
    assert pandoc_check(FIX / case / "input.md") == expected


@pytest.mark.parametrize("case", [c for c in IDS if "-check-" not in c])
def test_valid_fixture_is_clean(case):
    assert pandoc_check(FIX / case / "input.md") == []


def test_latex_smoke():
    """LaTeX output is not compared byte for byte; it must carry the gb4e example and the font switch."""
    from impls import DIALECT, FILTER, PANDOC, run

    r = run([PANDOC, "-f", DIALECT, "-L", FILTER, "-t", "latex", FIX / "l2-gloss-fm-font" / "input.md"])
    assert r.returncode == 0, r.stderr
    for needle in ("\\begin{exe}", "\\label{ex-palit}", "\\gll ", "\\fwmdswitch{seh}", "\\trans "):
        assert needle in r.stdout, needle
