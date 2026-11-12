"""bridge_core.workspace reads a format-4 workspace as the app does, and bridge_core.library
describes its Python library with the same brick ids and metadata as the same library in format 3.

- The schemas it holds are the app's, common/contracts/schemas/*.schema.json, without their
  descriptions, and the cases in common/contracts/test/fixtures/workspace-format.json, which the
  app's readers run too, read the same here.
- A format-3 library, tests/library, converted to format 4 as the format maps its files, describes
  the same: the same name, package and bricks, each with the same metadata and code.
"""

import json
import shutil
import sys
import tomllib
from pathlib import Path

import pytest

import bridge_core.importer as importer
import bridge_core.library as library
from bridge_core import workspace

HERE = Path(__file__).parent
CONTRACTS = HERE.parents[2] / "contracts"
SHARED = json.loads((CONTRACTS / "test" / "fixtures" / "workspace-format.json").read_text(encoding="utf-8"))
LIBRARY = HERE / "library"


@pytest.fixture(autouse=True)
def unload():
    yield
    for name in [n for n in sys.modules if n.split(".")[0] in ("geo", "lab")]:
        del sys.modules[name]
    for name in [n for n in importer._modules_store if n.split(".")[0] in ("geo", "lab")]:
        del importer._modules_store[name]


def without_descriptions(schema):
    """A schema without what only people read: $schema, title and description, whose values are
    text, unlike settings.json's property named description."""
    if isinstance(schema, dict):
        return {k: without_descriptions(v) for k, v in schema.items() if not (k in ("$schema", "title", "description") and isinstance(v, str))}
    return schema


@pytest.mark.parametrize("name, schema", [
    ("settings", workspace.SETTINGS_SCHEMA), ("pyenv", workspace.PYENV_SCHEMA), ("renv", workspace.RENV_SCHEMA),
])
def test_the_schemas_are_the_apps(name, schema):
    text = (CONTRACTS / "schemas" / f"{name}.schema.json").read_text(encoding="utf-8")
    assert schema == without_descriptions(json.loads(text))


READERS = {"settings.json": workspace.read_settings, "pyenv.json": workspace.read_pyenv, "renv.json": workspace.read_renv}


@pytest.mark.parametrize("case", SHARED["files"], ids=lambda c: f"{c['file']} {c.get('text', json.dumps(c.get('content')))}")
def test_reads_each_file_as_the_app_does(case):
    text = case.get("text", json.dumps(case.get("content")))
    reader = READERS[case["file"]]
    if case.get("error") == "newer":
        with pytest.raises(workspace.NewerFormatError) as err:
            reader(text)
        assert not isinstance(err.value, workspace.WorkspaceError)
    elif case.get("error") == "invalid":
        with pytest.raises(workspace.WorkspaceError, match=case["file"]):
            reader(text.encode("utf-8"))
    else:
        read = reader(text)
        assert read == json.loads(text)
        if "library" in case:
            assert workspace.library_names(read) == case["library"]


@pytest.mark.parametrize("case", SHARED["listings"], ids=lambda c: json.dumps(c["paths"]))
def test_tells_a_listings_format_as_the_app_does(case):
    assert workspace.detect_format(case["paths"], lock=case.get("lock"), pyproject=case.get("pyproject")) == case["format"]


def test_refuses_a_newer_format_naming_the_file_and_both_formats():
    with pytest.raises(workspace.NewerFormatError) as err:
        workspace.read_pyenv('{"format": 5, "packages": "whatever format 5 means"}')
    assert str(err.value) == "pyenv.json was made by a newer dagboard.ai: it has format 5, and this reads up to 4"
    assert (err.value.file, err.value.format, err.value.newest) == ("pyenv.json", 5, 4)


def test_names_each_problem_with_its_place():
    with pytest.raises(workspace.WorkspaceError) as err:
        workspace.read_settings('{"format": 4, "name": "", "library": {"python": "my-lib"}}')
    assert str(err.value) == (
        "settings.json: /name: must be at least 1 characters long; /library/python: must match ^[A-Za-z_][A-Za-z0-9_]*$"
    )
    with pytest.raises(workspace.WorkspaceError, match=r"pyenv.json: /packages/Scipy: \"Scipy\" isn't a name this file takes"):
        workspace.read_pyenv('{"format": 4, "packages": {"Scipy": "*"}}')
    with pytest.raises(workspace.WorkspaceError, match="settings.json isn't JSON"):
        workspace.read_settings(b'{"format": 4, \xff}')


def write(root, files):
    for path, text in files.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text(text)
    return root


def test_tells_a_folders_format(tmp_path):
    assert workspace.folder_format(tmp_path) == {"format": 4, "by": "empty"}
    write(tmp_path, {"pyproject.toml": '[tool.bricks]\nname = "lab"\n', "lab/__init__.py": "", ".venv/lib/x.py": ""})
    assert workspace.folder_format(tmp_path) == {"format": 3, "by": "bricks table"}
    assert not workspace.is_format4(tmp_path)
    write(tmp_path, {".dagboard/lock.json": '{"format": 3}'})
    assert workspace.folder_format(tmp_path) == {"format": 3, "by": "lock"}
    write(tmp_path, {".dagboard/lock.json": '{"format": 4}'})
    assert workspace.is_format4(tmp_path)
    write(tmp_path, {".dagboard/lock.json": '{"format": 5}'})
    with pytest.raises(workspace.NewerFormatError, match=r"\.dagboard/lock\.json was made by a newer"):
        workspace.is_format4(tmp_path)


def test_a_folder_is_format_4_only_by_what_only_format_4_has(tmp_path):
    # A folder of dagboards alone is an empty format-4 workspace, which has no library to describe
    write(tmp_path, {"dagboards/Prices.dgb": "{}"})
    assert workspace.folder_format(tmp_path) == {"format": 4, "by": "workspace files"}
    assert not workspace.is_format4(tmp_path)
    write(tmp_path, {"logicbricks/python/lab/__init__.py": ""})
    assert workspace.is_format4(tmp_path)


def test_reads_the_python_library_named_by_settings_json(tmp_path):
    write(tmp_path, {
        "settings.json": '{"format": 4, "version": "1.5.0", "library": {"python": "lab", "r": "rlab"}, "later": 1}',
        "pyenv.json": '{"format": 4, "packages": {"scipy": ">=1.14"}, "browserExclude": ["web"]}',
        "logicbricks/python/lab/__init__.py": "",
        "logicbricks/python/old/__init__.py": "",
    })
    found = workspace.python_library(tmp_path)
    assert (found.name, found.package, found.version, found.packages, found.browser_exclude) == ("lab", "lab", "1.5.0", {"scipy": ">=1.14"}, ["web"])
    assert Path(found.root) == tmp_path / "logicbricks" / "python"
    assert Path(found.folder) == tmp_path / "logicbricks" / "python" / "lab"
    assert found.settings["later"] == 1


def test_a_workspace_without_settings_json_has_the_library_workspace(tmp_path):
    write(tmp_path, {"logicbricks/python/workspace/__init__.py": ""})
    found = workspace.python_library(tmp_path)
    assert (found.name, found.version, found.packages, found.browser_exclude) == ("workspace", None, {}, [])


def test_refuses_a_workspace_without_its_librarys_package(tmp_path):
    write(tmp_path, {"settings.json": '{"format": 4, "library": {"python": "lab"}}', "logicbricks/python/old/__init__.py": ""})
    with pytest.raises(workspace.WorkspaceError, match=r"has no Python library lab: logicbricks/python/lab/__init__.py isn't there"):
        workspace.python_library(tmp_path)


def to_format4(folder, dest):
    """A format-3 workspace converted to format 4, as the format maps its files: the package
    <library>/ moves to logicbricks/python/<library>/, [tool.bricks] name and [project] version go
    to settings.json, [tool.bricks] packages and browser-exclude to pyenv.json, and pyproject.toml
    goes. Every other file stays where it is."""
    pyproject = tomllib.loads((folder / "pyproject.toml").read_text())
    bricks, project = pyproject["tool"]["bricks"], pyproject["project"]
    name = bricks["name"]
    shutil.copytree(folder, dest, ignore=shutil.ignore_patterns("pyproject.toml", name, "__pycache__"))
    shutil.copytree(folder / name, dest / "logicbricks" / "python" / name, ignore=shutil.ignore_patterns("__pycache__"))
    settings = {"format": 4, "version": project["version"], "library": {"python": name}}
    pyenv = {"format": 4, "packages": {p: "*" for p in bricks.get("packages", [])}, "browserExclude": bricks.get("browser-exclude", [])}
    (dest / "settings.json").write_text(json.dumps(settings))
    (dest / "pyenv.json").write_text(json.dumps(pyenv))
    return dest


@pytest.fixture
def format3(tmp_path):
    """tests/library as a format-3 workspace whose package has the library's name, as the app
    keeps one, with a workspace's other files beside it."""
    folder = shutil.copytree(LIBRARY, tmp_path / "format3", ignore=shutil.ignore_patterns("__pycache__"))
    pyproject = folder / "pyproject.toml"
    pyproject.write_text(pyproject.read_text().replace('name = "shapes"', 'name = "geo"\npackages = ["requests"]'))
    write(folder, {"dagboards/Shapes.dgb": "{}\n", "data/handle.py": "def handle(x):\n    return x\n", "README.md": "# Shapes\n"})
    return folder


@pytest.mark.parametrize("browser", [True, False])
def test_a_format4_workspace_describes_as_its_format3_original(format3, tmp_path, browser):
    before = library.describe(format3, browser=browser)
    for name in [n for n in sys.modules if n.split(".")[0] == "geo"]:
        del sys.modules[name]
    converted = to_format4(format3, tmp_path / "format4")
    assert not (converted / "geo").exists()
    after = library.describe(converted, browser=browser)
    # The same library, package and bricks, each with the same module path, metadata and code: so
    # the same ids. Format 4 names no distribution, so the library's name stands for it.
    assert {k: after[k] for k in ("name", "package", "version", "bricks")} == {k: before[k] for k in ("name", "package", "version", "bricks")}
    assert (before["distribution"], after["distribution"]) == ("shapes-fixture", "geo")
    assert [b["path"] for b in after["bricks"]] == (["flat.area", "volume"] if browser else ["flat.area", "volume", "web.download"])
    assert library.to_json(after) == library.to_json({**before, "distribution": "geo"})


def test_the_command_describes_a_format4_workspace(format3, tmp_path, capsys):
    converted = to_format4(format3, tmp_path / "format4")
    library.main([str(converted), "--browser", "-o", str(tmp_path / "geo.json")])
    described = json.loads((tmp_path / "geo.json").read_text())
    assert (described["name"], described["package"], described["version"]) == ("geo", "geo", "0.2.0")
    assert capsys.readouterr().err.splitlines() == ["geo: 2 bricks"]


def test_describes_only_the_library_settings_json_names(format3, tmp_path):
    converted = to_format4(format3, tmp_path / "format4")
    write(converted, {"logicbricks/python/lab/__init__.py": "", "logicbricks/python/lab/x.py": "def handle(x: int) -> int:\n    return x\n"})
    assert library.describe(converted)["package"] == "geo"
    (converted / "settings.json").write_text('{"format": 4, "version": "1.0.0", "library": {"python": "lab"}}')
    described = library.describe(converted)
    assert (described["name"], [b["path"] for b in described["bricks"]]) == ("lab", ["x"])


def test_fails_for_what_a_format4_workspace_lacks_or_gets_wrong(format3, tmp_path):
    converted = to_format4(format3, tmp_path / "format4")
    pyenv = converted / "pyenv.json"
    pyenv.write_text('{"format": 4, "browserExclude": ["web", "solid"]}')
    with pytest.raises(library.LibraryError, match="pyenv.json's browserExclude names solid, which isn't a module of geo"):
        library.describe(converted, browser=True)
    pyenv.write_text('{"format": 4}')
    write(converted, {"logicbricks/python/geo/flat/fetched.py": "from geo.web.client import fetch\n\n\ndef handle(url: str) -> str:\n    return fetch(url)\n"})
    pyenv.write_text('{"format": 4, "browserExclude": ["web"]}')
    with pytest.raises(library.LibraryError, match=r"pyenv.json's browserExclude leaves out modules that bricks import: geo\.flat\.fetched imports geo\.web\.client"):
        library.describe(converted, browser=True)
    (converted / "settings.json").write_text('{"format": 4, "library": {"python": "geo"}}')
    with pytest.raises(library.LibraryError, match="settings.json in .* has no version"):
        library.describe(converted)
    (converted / "settings.json").write_text('{"format": 5}')
    with pytest.raises(library.LibraryError, match="settings.json was made by a newer dagboard.ai"):
        library.describe(converted)
    (converted / "settings.json").write_text('{"format": 4, "version": "1.0.0", "library": {"python": "lab"}}')
    with pytest.raises(library.LibraryError, match="has no Python library lab"):
        library.describe(converted)
    with pytest.raises(SystemExit, match="bridge_core.library: .* has no Python library lab"):
        library.main([str(converted)])
