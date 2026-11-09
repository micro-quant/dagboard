"""Ruff finds nothing in the package and its tests, with this project's configuration
([tool.ruff] in pyproject.toml): unused imports, the import order, pycodestyle's errors, the older
syntax pyupgrade rewrites, and the public functions without a docstring or type annotations."""

import pathlib
import subprocess
import sys

import pytest

PROJECT = pathlib.Path(__file__).resolve().parent.parent
RUFF = pathlib.Path(sys.executable).with_name("ruff")


@pytest.mark.skipif(sys.platform == "emscripten", reason="Pyodide can't start ruff")
@pytest.mark.skipif(not (PROJECT / "bridge_core").is_dir(), reason="needs the bridge_core package")
def test_ruff_finds_nothing():
    result = subprocess.run(
        [RUFF, "check", "--no-cache", "--output-format", "concise", "."],
        cwd=PROJECT,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr
