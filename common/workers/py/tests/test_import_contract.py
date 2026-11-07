"""The import-linter contracts in pyproject.toml fail on each forbidden import and pass on clean code:
bridge_core's, bridge_core.analysis', which reads code without running it, and
bridge_core.scan's, which reads code from outside the workspace the same way.

Each case writes a small bridge_core package to a temporary folder and runs lint-imports there with
this project's configuration, as lint-imports runs on the real package.
"""

import pathlib
import re
import subprocess
import sys
import tomllib

import pytest

PROJECT = pathlib.Path(__file__).resolve().parent.parent
LINT_IMPORTS = pathlib.Path(sys.executable).with_name("lint-imports")

pytestmark = pytest.mark.skipif(sys.platform == "emscripten", reason="Pyodide can't start lint-imports")


def lint_imports(cwd):
    return subprocess.run(
        [LINT_IMPORTS, "--config", PROJECT / "pyproject.toml", "--no-cache"],
        cwd=cwd,
        capture_output=True,
        text=True,
    )


def contract_modules():
    """The modules of bridge_core that the contracts name, as sources or as forbidden imports."""
    config = tomllib.loads((PROJECT / "pyproject.toml").read_text())["tool"]["importlinter"]
    names = {
        name
        for contract in config["contracts"]
        for name in [*contract.get("source_modules", []), *contract.get("forbidden_modules", [])]
    }
    return sorted(name.split(".", 1)[1] for name in names if name.startswith("bridge_core."))


def package(root, files):
    """Writes a bridge_core package with files, keyed by their path inside it, under root. Each
    module of bridge_core that a contract names and files leave out is an empty package, since
    lint-imports refuses a contract naming a module the package lacks: a sample then breaks a
    contract only by what files import."""
    stubs = {}
    for name in contract_modules():
        path = name.replace(".", "/")
        if not any(p == path + ".py" or p.startswith(path + "/") for p in files):
            stubs[path + "/__init__.py"] = ""
    files = {**stubs, **files}
    for path, source in files.items():
        file = root / "bridge_core" / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(source)
        for folder in [file.parent, *file.parent.parents]:
            if folder == root:
                break
            (folder / "__init__.py").touch()
    return root


def test_passes_on_clean_code(tmp_path):
    result = lint_imports(
        package(
            tmp_path,
            {
                "encoder.py": "import json\nimport math\nfrom typing import Any\n",
                "runner.py": "from bridge_core import encoder\nfrom .meta import describe\n",
                "meta.py": "import inspect\n\ndef describe(fn):\n    return inspect.signature(fn)\n",
                "importer.py": "import importlib.util\nimport numpy\n",
                "analysis/notebook.py": "import ast\nimport json\nfrom bridge_core import syntax\n",
                "syntax.py": "import faasd_pb2\n",
                "scan.py": "import ast\nimport zlib\nfrom bridge_core.analysis import notebook\n",
            },
        )
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "Contracts: 3 kept, 0 broken." in result.stdout


@pytest.mark.parametrize(
    "path, source, forbidden",
    [
        ("runner.py", "import grpc\n", "grpc"),
        ("cluster.py", "from kubernetes import client\n", "kubernetes"),
        ("runner.py", "import subprocess\n", "subprocess"),
        ("pool/__init__.py", "from threading import Lock\n", "threading"),
        ("runtime/host.py", "def connect():\n    import socket\n", "socket"),
    ],
)
def test_fails_on_forbidden_import(tmp_path, path, source, forbidden):
    result = lint_imports(package(tmp_path, {path: source}))
    module = "bridge_core." + path.removesuffix(".py").removesuffix("/__init__").replace("/", ".")
    assert result.returncode == 1, result.stdout + result.stderr
    assert re.search(rf"- +{re.escape(module)} -> {forbidden} \(l\.", result.stdout), result.stdout


@pytest.mark.parametrize(
    "files, forbidden, chain",
    [
        ({"analysis/notebook.py": "import numpy as np\n"}, "numpy", ["bridge_core.analysis.notebook"]),
        ({"analysis/python.py": "def frames():\n    import pandas\n"}, "pandas", ["bridge_core.analysis.python"]),
        ({"analysis/__init__.py": "from google.protobuf import json_format\n"}, "google", ["bridge_core.analysis"]),
        ({"analysis/python.py": "import importlib.util\n"}, "importlib", ["bridge_core.analysis.python"]),
        ({"analysis/python.py": "import runpy\n"}, "runpy", ["bridge_core.analysis.python"]),
        (
            {"analysis/__main__.py": "from bridge_core import runner\n", "runner.py": ""},
            "bridge_core.runner",
            ["bridge_core.analysis.__main__"],
        ),
        (
            {"analysis/python.py": "from bridge_core.importer import import_module\n", "importer.py": ""},
            "bridge_core.importer",
            ["bridge_core.analysis.python"],
        ),
        # Through another module of bridge_core: the encoder brings numpy
        (
            {"analysis/notebook.py": "from bridge_core import encoder\n", "encoder.py": "import numpy\n"},
            "numpy",
            ["bridge_core.analysis.notebook", "bridge_core.encoder"],
        ),
    ],
)
def test_analysis_fails_on_forbidden_import(tmp_path, files, forbidden, chain):
    result = lint_imports(package(tmp_path, files))
    assert result.returncode == 1, result.stdout + result.stderr
    assert "Contracts: 2 kept, 1 broken." in result.stdout
    links = [*chain, forbidden]
    pattern = r"\s+".join(rf"-?\s*{re.escape(a)} -> {re.escape(b)} \(l\.\d+\)" for a, b in zip(links, links[1:]))
    assert re.search(pattern, result.stdout), result.stdout


@pytest.mark.parametrize(
    "files, forbidden, chain",
    [
        ({"scan.py": "import importlib.util\n"}, "importlib", ["bridge_core.scan"]),
        ({"scan.py": "def run():\n    import runpy\n"}, "runpy", ["bridge_core.scan"]),
        ({"scan.py": "from bridge_core import runner\n", "runner.py": ""}, "bridge_core.runner", ["bridge_core.scan"]),
        # Through another module of bridge_core: the encoder brings numpy
        (
            {"scan.py": "from bridge_core import encoder\n", "encoder.py": "import numpy\n"},
            "numpy",
            ["bridge_core.scan", "bridge_core.encoder"],
        ),
    ],
)
def test_scan_fails_on_forbidden_import(tmp_path, files, forbidden, chain):
    result = lint_imports(package(tmp_path, files))
    assert result.returncode == 1, result.stdout + result.stderr
    assert "Contracts: 2 kept, 1 broken." in result.stdout
    links = [*chain, forbidden]
    pattern = r"\s+".join(rf"-?\s*{re.escape(a)} -> {re.escape(b)} \(l\.\d+\)" for a, b in zip(links, links[1:]))
    assert re.search(pattern, result.stdout), result.stdout


@pytest.mark.skipif(not (PROJECT / "bridge_core").is_dir(), reason="needs the bridge_core package")
def test_bridge_core_keeps_the_contract():
    # import-linter skips folders without an __init__.py, so the contract wouldn't cover them.
    folders = {file.parent for file in (PROJECT / "bridge_core").rglob("*.py")}
    assert [f for f in folders if not (f / "__init__.py").is_file()] == []
    result = lint_imports(PROJECT)
    assert result.returncode == 0, result.stdout + result.stderr
