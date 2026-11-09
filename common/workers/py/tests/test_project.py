"""bridge_core.analysis reads a project uploaded as a zip without running it.

- The sample, analysis/projects/sales_project, gives the expected overview beside it, byte for byte,
  in CPython and in Pyodide, once projects.py zips it with the files a project leaves out, as the
  zip beside it is.
- The other cases build their zips here.
- Every overview is checked against common/contracts/ai/project-analysis.json with jsonschema, which
  Pyodide doesn't have, so the check is skipped there.
"""
import io
import json
import warnings
import zipfile

import pytest

from bridge_core.analysis import (
    AnalysisError,
    analyze,
    analyze_project,
    analyze_sheet,
    project,
    read_code,
    read_sheet,
    sheet_tables,
    to_json,
)
from bridge_core.analysis.__main__ import main
from projects import (
    BOOK,
    HISTORY,
    LEFT_OUT,
    PROJECTS,
    SAMPLE,
    book,
    book_files,
    history,
    sample,
    sample_files,
    zip_of,
)
from test_analysis import HERE, PYODIDE, nb
from workbooks import F, Sheet, sales, workbook

SCHEMA = HERE.parent.parent.parent / "contracts" / "ai" / "project-analysis.json"

if PYODIDE:
    VALIDATOR = None
else:
    import jsonschema

    VALIDATOR = jsonschema.Draft202012Validator(json.loads(SCHEMA.read_text()))


def overview(files, name="project.zip", **options):
    result = analyze_project(name, zip_of(files, **options))
    if VALIDATOR:
        VALIDATOR.validate(result)
    return result


def entry(result, path):
    return next(f for f in result["files"] if f["path"] == path)


@pytest.mark.parametrize("name, build", [(SAMPLE, sample), (BOOK, book), (HISTORY, history)])
def test_the_samples_give_their_expected_overviews(name, build):
    # The zip kept in analysis/projects, for the Pyodide host's and the monoserver's tests, is the one its files make
    assert (PROJECTS / f"{name}.zip").read_bytes() == build()
    result = analyze_project(f"{name}.zip", build())
    if VALIDATOR:
        VALIDATOR.validate(result)
    assert to_json(result) == (PROJECTS / f"{name}.analysis.json").read_text(encoding="utf-8")


@pytest.mark.skipif(PYODIDE, reason="Pyodide has no jsonschema")
def test_the_schema_is_a_valid_json_schema():
    jsonschema.Draft202012Validator.check_schema(json.loads(SCHEMA.read_text()))


def test_the_sample_s_entry_points_reach_its_modules_and_data():
    result = analyze_project(f"{SAMPLE}.zip", sample())
    entries = [f["path"] for f in result["files"] if f["entry"]]
    assert entries == ["sales_project/report.ipynb", "sales_project/run_report.py"]
    for path in entries:
        assert entry(result, path)["imports"] == ["sales_project/sales/metrics.py"]
        assert entry(result, path)["reads"] == ["sales_project/data/orders.csv"]
    assert entry(result, "sales_project/sales/metrics.py")["imports"] == ["sales_project/sales/clean.py"]
    assert entry(result, "sales_project/tests/check_metrics.py")["test"] is True
    assert result["root"] == "sales_project/"
    # Nothing it leaves out is listed among its files
    paths = {f["path"] for f in result["files"]}
    assert not paths & set(LEFT_OUT)
    assert sum(s["files"] for s in result["skipped"]) == len(LEFT_OUT)


def test_the_command_prints_the_overview_and_a_member_s_analysis(tmp_path, capsys):
    path = tmp_path / f"{SAMPLE}.zip"
    path.write_bytes(sample())
    main([str(path)])
    assert capsys.readouterr().out == (PROJECTS / f"{SAMPLE}.analysis.json").read_text(encoding="utf-8")
    main([str(path), "--member", "sales_project/run_report.py"])
    printed = json.loads(capsys.readouterr().out)
    assert printed["source"]["name"] == f"{SAMPLE}.zip/sales_project/run_report.py"
    with pytest.raises(SystemExit, match=r"is left out of the project, as a hidden file or folder"):
        main([str(path), "--member", "sales_project/.env"])


@pytest.mark.parametrize("path", sorted(p for p in sample_files() if p.endswith((".py", ".ipynb"))))
def test_a_member_reads_as_the_file_alone(path):
    data = sample()
    alone = sample_files()[path]
    name = f"{SAMPLE}.zip/{path}"
    assert analyze(f"{SAMPLE}.zip", data, path) == analyze(name, alone)
    assert read_code(f"{SAMPLE}.zip", data, None, path) == read_code(name, alone)
    # A path as Windows writes it, or from the folder it's in, is the same file
    assert analyze(f"{SAMPLE}.zip", data, "./" + path.replace("/", "\\")) == analyze(name, alone)


def test_a_data_member_reads_whole():
    found = read_code(f"{SAMPLE}.zip", sample(), None, "sales_project/data/orders.csv")
    assert found["file"] == f"{SAMPLE}.zip/sales_project/data/orders.csv"
    assert [s["id"] for s in found["steps"]] == ["file"]
    assert found["steps"][0]["source"].startswith("date,region,units,price\n")


@pytest.mark.parametrize(
    "member, message",
    [
        ("sales_project/.env", r"^sales_project.zip/sales_project/.env is left out of the project, as a hidden file or folder, so it isn't read$"),
        ("sales_project/.git/HEAD", r"left out of the project, as a hidden file or folder"),
        ("sales_project/sales/__pycache__/clean.cpython-313.pyc", r"left out of the project, as a generated file"),
        ("sales_project/missing.py", r"^sales_project.zip has no file sales_project/missing.py$"),
    ],
)
def test_a_member_the_project_doesn_t_keep_is_refused(member, message):
    with pytest.raises(AnalysisError, match=message):
        read_code(f"{SAMPLE}.zip", sample(), None, member)
    with pytest.raises(AnalysisError, match=message):
        analyze(f"{SAMPLE}.zip", sample(), member)


def test_only_a_zip_is_a_project_or_has_members():
    with pytest.raises(AnalysisError, match=r"^report.py isn't a zip \(.zip\), which is what a project is read from$"):
        analyze_project("report.py", b"x = 1\n")
    with pytest.raises(AnalysisError, match=r"^report.py isn't a zip \(.zip\), so it has no file a.py$"):
        analyze("report.py", b"x = 1\n", "a.py")
    with pytest.raises(AnalysisError, match=r"^notes.zip isn't a zip that can be read$"):
        analyze_project("notes.zip", b"PK\x03\x04 but not really")


def test_a_zip_over_the_caps_is_refused(monkeypatch):
    with pytest.raises(AnalysisError, match=r"^big.zip is 20.0 MB, over the 20 MB a zip can be$"):
        analyze_project("big.zip", b"\0" * (20 * 1024 * 1024 + 1))
    many = {f"p/m{i}.py": b"" for i in range(project.MAX_FILES + 1)}
    with pytest.raises(AnalysisError, match=r"^many.zip holds 201 files, leaving out .*, over the 200 a project can hold"):
        analyze_project("many.zip", zip_of(many))
    # What it leaves out doesn't count
    kept = {f"p/m{i}.py": b"" for i in range(project.MAX_FILES)}
    assert len(overview({**kept, **{f"p/.git/o{i}": b"" for i in range(50)}})["files"]) == project.MAX_FILES
    monkeypatch.setattr(project, "MAX_UNPACKED", 1000)
    with pytest.raises(AnalysisError, match=r"^large.zip unpacks to 0.0 MB, over the 0 MB a project can"):
        analyze_project("large.zip", zip_of({"p/a.csv": b"0" * 600, "p/b.csv": b"0" * 600}, zipfile.ZIP_DEFLATED))


def test_a_file_over_the_size_a_file_can_be_is_listed_but_not_read(monkeypatch):
    monkeypatch.setattr(project, "MAX_SIZE", 1000)
    data = zip_of({"p/big.py": b"#" * 2000, "p/small.py": b"import pandas\n"}, zipfile.ZIP_DEFLATED)
    result = analyze_project("p.zip", data)
    assert entry(result, "p/big.py")["issue"] == "p.zip/p/big.py is 0.0 MB, over the 0 MB a file can be"
    assert entry(result, "p/small.py")["packages"] == ["pandas"]
    with pytest.raises(AnalysisError, match=r"^p.zip/p/big.py is 0.0 MB, over the 0 MB a file can be$"):
        read_code("p.zip", data, None, "p/big.py")


def test_what_a_project_doesn_t_need_is_left_out():
    files = {
        "p/main.py": b"print(1)\n",
        "p/.DS_Store": b"",
        "p/.github/workflows/ci.yml": b"",
        "p/node_modules/x/index.js": b"",
        "p/pkg.egg-info/PKG-INFO": b"",
        "p/venv/lib/x.py": b"",
        "p/lib/python3.12/site-packages/numpy/__init__.py": b"",
        "p/env/pyvenv.cfg": b"",
        "p/env/bin/python": b"",
        "p/native.so": b"",
        "p/cache.pyc": b"",
    }
    result = overview(files)
    assert [f["path"] for f in result["files"]] == ["p/main.py"]
    assert [(s["path"], s["reason"], s["files"]) for s in result["skipped"]] == [
        ("p/.DS_Store", "hidden", 1),
        ("p/.github/", "hidden", 1),
        ("p/cache.pyc", "compiled", 1),
        ("p/env/", "environment", 2),
        ("p/lib/python3.12/site-packages/", "environment", 1),
        ("p/native.so", "compiled", 1),
        ("p/node_modules/", "generated", 1),
        ("p/pkg.egg-info/", "generated", 1),
        ("p/venv/", "environment", 1),
    ]


def test_links_encrypted_files_unsafe_paths_and_duplicates_are_left_out():
    buffer = io.BytesIO(zip_of({}))
    with warnings.catch_warnings(), zipfile.ZipFile(buffer, "a") as archive:
        warnings.simplefilter("ignore")
        link = zipfile.ZipInfo("p/link.py")
        link.external_attr = 0o120777 << 16
        archive.writestr(link, "../../etc/passwd")
        archive.writestr("p/locked.py", b"x = 1\n")
        for name in ("../evil.py", "/abs.py", "C:/win.py", "p/../../up.py", "p/kept.py", "p/kept.py", "p\\back.py"):
            archive.writestr(name, b"x = 1\n")
        archive.writestr("p/folder/", b"")
    data = encrypted(buffer.getvalue(), "p/locked.py")
    result = analyze_project("p.zip", data)
    if VALIDATOR:
        VALIDATOR.validate(result)
    assert [f["path"] for f in result["files"]] == ["p/back.py", "p/kept.py"]
    assert sorted((s["path"], s["reason"]) for s in result["skipped"]) == [
        ("../evil.py", "unsafe-path"),
        ("/abs.py", "unsafe-path"),
        ("C:/win.py", "unsafe-path"),
        ("p/../../up.py", "unsafe-path"),
        ("p/kept.py", "duplicate"),
        ("p/link.py", "link"),
        ("p/locked.py", "encrypted"),
    ]
    with pytest.raises(AnalysisError, match=r"^p.zip/p/link.py is left out of the project, as a symbolic link"):
        read_code("p.zip", data, None, "p/link.py")


def encrypted(data, name):
    """The zip with the file marked encrypted in its central directory, which zipfile can't write."""
    data = bytearray(data)
    at = data.find(b"PK\x01\x02")
    while at >= 0:
        length = int.from_bytes(data[at + 28 : at + 30], "little")
        if data[at + 46 : at + 46 + length] == name.encode():
            data[at + 8] |= 0x1
        at = data.find(b"PK\x01\x02", at + 4)
    return bytes(data)


def test_a_damaged_file_is_an_issue_and_refused():
    data = bytearray(zip_of({"p/a.py": b"x = 1\n", "p/b.py": b"import numpy\n"}))
    data[data.index(b"x = 1")] = ord("y")
    result = analyze_project("p.zip", bytes(data))
    assert entry(result, "p/a.py")["issue"] == "p.zip/p/a.py can't be unpacked: the zip is damaged"
    assert entry(result, "p/b.py")["packages"] == ["numpy"]
    with pytest.raises(AnalysisError, match=r"^p.zip/p/a.py can't be unpacked: the zip is damaged$"):
        analyze("p.zip", bytes(data), "p/a.py")


def test_imports_resolve_from_the_importer_up_and_in_src():
    files = {
        "src/pricing/__init__.py": b"",
        "src/pricing/options.py": b"from ..shared import util\nfrom . import curves\nfrom .curves import zero\n",
        "src/pricing/curves.py": b"import math\nimport scipy.stats\n",
        "src/shared/util.py": b"",
        "scripts/run.py": b"from pricing.options import price\nimport helpers\nimport yaml\n\nprice()\n",
        "scripts/helpers.py": b"import os, sys\n",
        "spaces/ns/mod.py": b"",
        "scripts/use_ns.py": b"import spaces.ns.mod\nimport spaces.ns\n",
    }
    result = overview(files)
    assert entry(result, "src/pricing/options.py")["imports"] == ["src/pricing/curves.py", "src/shared/util.py"]
    assert entry(result, "scripts/run.py")["imports"] == ["scripts/helpers.py", "src/pricing/options.py"]
    assert entry(result, "scripts/run.py")["packages"] == ["yaml"]
    assert entry(result, "scripts/run.py")["entry"] is True
    assert entry(result, "src/pricing/curves.py")["packages"] == ["scipy"]
    assert entry(result, "src/pricing/curves.py")["importedBy"] == ["src/pricing/options.py"]
    assert entry(result, "scripts/helpers.py")["packages"] == []
    # A namespace package, with no __init__.py, is the project's
    assert entry(result, "scripts/use_ns.py")["imports"] == ["spaces/ns/mod.py"]
    assert entry(result, "scripts/use_ns.py")["packages"] == []
    assert result["packages"] == ["scipy", "yaml"]
    assert result["root"] == ""


def test_a_relative_import_of_a_package_s_name_reaches_its_init():
    result = overview({"p/pkg/__init__.py": b"VALUE = 1\n", "p/pkg/use.py": b"from . import VALUE\nfrom .. import top\n"})
    assert entry(result, "p/pkg/use.py")["imports"] == ["p/pkg/__init__.py"]


@pytest.mark.parametrize(
    "source, runs",
    [
        (b"def f():\n    return 1\n\nCONSTANT = 2\nlogger = make_logger()\n", False),
        (b"def f():\n    return 1\n\nif __name__ == '__main__':\n    f()\n", True),
        (b"import pandas as pd\n\nframe = pd.read_csv('x.csv')\nprint(frame)\n", True),
        (b"for i in range(3):\n    pass\n", True),
        (b"with open('x') as f:\n    pass\n", True),
    ],
)
def test_a_module_is_an_entry_point_when_it_runs_something(source, runs):
    assert overview({"p/m.py": source})["files"][0]["entry"] is runs


def test_tests_are_marked_and_aren_t_entry_points():
    files = {f"p/{name}": b"print(1)\n" for name in ("test_a.py", "a_test.py", "conftest.py", "tests/helper.py", "test/data.csv")}
    files["p/__main__.py"] = b"from . import a_test\n"
    result = overview(files)
    assert [(f["path"], f["test"], f["entry"]) for f in result["files"]] == [
        ("p/__main__.py", False, True),
        ("p/a_test.py", True, False),
        ("p/conftest.py", True, False),
        ("p/test/data.csv", True, False),
        ("p/test_a.py", True, False),
        ("p/tests/helper.py", True, False),
    ]


def test_a_notebook_s_title_imports_runs_and_reads():
    files = {
        "p/nb/analysis.ipynb": nb(
            {"cell_type": "markdown", "source": "Intro\n=====\n"},
            "%run ../helpers.py\n%run -i setup\nimport numpy as np\nfrom shared import io_tools",
            "%%bash\nimport nothing",
            "df = load('data/prices.csv')\nother = load(r'..\\\\data\\\\rates.csv')",
            "x = (",
        ),
        "p/helpers.py": b"",
        "p/nb/setup.py": b"",
        "p/shared/io_tools.py": b"",
        "p/data/prices.csv": b"",
        "p/data/rates.csv": b"",
        "p/r.ipynb": nb("x <- 1", metadata={"kernelspec": {"name": "ir", "display_name": "R", "language": "R"}}),
    }
    result = overview(files)
    found = entry(result, "p/nb/analysis.ipynb")
    assert found["title"] == "Intro"
    assert found["imports"] == ["p/helpers.py", "p/nb/setup.py", "p/shared/io_tools.py"]
    assert found["packages"] == ["numpy"]
    assert found["reads"] == ["p/data/prices.csv", "p/data/rates.csv"]
    assert found["issue"] == "1 of its cells don't parse as Python, so what they import isn't known"
    assert entry(result, "p/r.ipynb")["entry"] is True
    assert entry(result, "p/r.ipynb")["issue"] == "project.zip/p/r.ipynb runs on the R kernel, in R, and only Python notebooks can be read"


def test_the_files_its_code_reads_other_than_code_are_named_as_data_files_under_the_zip_s_name():
    code = b"""import pandas as pd
prices = pd.read_csv("data/prices.csv")
first = pd.read_csv("rates!.csv")
second = pd.read_csv("rates?.csv")
notes = open("notes.md").read()
helpers = open("helpers.py").read()
missing = pd.read_csv("data/missing.csv")
"""
    files = {
        "p/run.py": code, "p/helpers.py": b"", "p/notes.md": b"# Notes\n", "p/data/prices.csv": b"a\n1\n", "p/data/unread.csv": b"a\n1\n",
        "p/rates!.csv": b"", "p/rates?.csv": b"",
    }
    result = overview(files, name="Ventes été (2024).zip")
    # Under the zip's name made safe, without the project's folder; a second file whose safe name is
    # the first's gets none, nor does code, nor a file the code doesn't read
    assert {f["path"]: f["dataFile"] for f in result["files"]} == {
        "p/data/prices.csv": "Ventes été _2024_/data/prices.csv",
        "p/data/unread.csv": None,
        "p/helpers.py": None,
        "p/notes.md": "Ventes été _2024_/notes.md",
        "p/rates!.csv": "Ventes été _2024_/rates_.csv",
        "p/rates?.csv": None,
        "p/run.py": None,
    }
    # A project with no folder of its own
    assert entry(overview({"run.py": b'open("prices.csv")\n', "prices.csv": b""}), "prices.csv")["dataFile"] == "project/prices.csv"


def test_a_file_too_large_to_read_gets_no_data_file(monkeypatch):
    data = zip_of({"p/run.py": b'open("big.csv")\nopen("small.csv")\n', "p/big.csv": b"a" * 10_000, "p/small.csv": b"a\n"}, zipfile.ZIP_DEFLATED)
    monkeypatch.setattr(project, "MAX_SIZE", len(data))
    result = analyze_project("p.zip", data)
    assert entry(result, "p/big.csv")["dataFile"] is None
    assert entry(result, "p/small.csv")["dataFile"] == "p/small.csv"


@pytest.mark.skipif(PYODIDE, reason="Pyodide doesn't load lzma")
def test_a_file_compressed_in_a_way_the_browser_can_t_unpack_gets_no_data_file():
    result = overview({"p/run.py": b'open("prices.csv")\n', "p/prices.csv": b"a\n"}, compression=zipfile.ZIP_LZMA)
    assert entry(result, "p/run.py")["reads"] == ["p/prices.csv"]
    assert entry(result, "p/prices.csv")["dataFile"] is None


def test_a_module_that_can_t_be_read_is_an_issue():
    result = overview({"p/broken.py": b"def f(:\n", "p/latin.py": "# -*- coding: utf-8 -*-\nname = '\xe9'\n".encode("latin-1")})
    assert entry(result, "p/broken.py")["issue"] == "It doesn't parse as Python, so what it imports isn't known"
    assert entry(result, "p/latin.py")["issue"] == (
        "project.zip/p/latin.py isn't Python source: it isn't text in UTF-8 or the encoding it declares"
    )


def test_requirements_files_and_pyproject_list_their_packages():
    files = {
        "p/requirements-dev.txt": b"# tools\n-r requirements.txt\n--index-url https://example.com\npytest>=8  # tests\n\nruff\n",
        "p/requirements.txt": b"pandas[performance]==2.2.3\n-e .\n",
        "p/pyproject.toml": (
            b'[project]\nname = "p"\ndependencies = ["numpy>=2", "scipy"]\n[project.optional-dependencies]\nplots = ["plotly"]\n'
            b'[tool.poetry.dependencies]\npython = "^3.12"\nrequests = ">=2.31"\nrich = "^13"\n'
        ),
        "p/broken/pyproject.toml": b"[project\n",
    }
    result = overview(files)
    assert [(r["file"], r["name"], r["spec"]) for r in result["requirements"]] == [
        ("p/pyproject.toml", "numpy", "numpy>=2"),
        ("p/pyproject.toml", "scipy", "scipy"),
        ("p/pyproject.toml", "plotly", "plotly"),
        ("p/pyproject.toml", "requests", "requests>=2.31"),
        ("p/pyproject.toml", "rich", "rich"),
        ("p/requirements-dev.txt", "pytest", "pytest>=8"),
        ("p/requirements-dev.txt", "ruff", "ruff"),
        ("p/requirements.txt", "pandas", "pandas[performance]==2.2.3"),
    ]


def test_requirements_from_a_url_name_their_package_or_are_left_out():
    lines = [
        "git+https://github.com/x/yfin.git#egg=yfin",
        "https://files.example.com/pkg-1.0-py3-none-any.whl",
        "https://files.example.com/my-tool-2.1.tar.gz",
        "yfin2 @ git+https://github.com/x/yfin2.git",
        "git+https://github.com/x/nameless.git",
        "https://github.com/x/y/archive/main.zip",
        "./libs/mylib",
        "libs/other",
        "-e .",
    ]
    result = overview({"p/requirements.txt": "\n".join(lines).encode()})
    assert [(r["name"], r["spec"]) for r in result["requirements"]] == [
        ("yfin", "git+https://github.com/x/yfin.git#egg=yfin"),
        ("pkg", "https://files.example.com/pkg-1.0-py3-none-any.whl"),
        ("my-tool", "https://files.example.com/my-tool-2.1.tar.gz"),
        ("yfin2", "yfin2 @ git+https://github.com/x/yfin2.git"),
    ]


def test_kinds_and_titles():
    files = {
        "p/a.ipynb": nb("x = 1"),
        "p/b.py": b'"""\n  The first line\n  of a docstring.\n"""\n',
        "p/c.CSV": b"",
        "p/d.parquet": b"",
        "p/docs/guide.rst": b"Guide\n=====\n",
        "p/LICENSE": b"",
        "p/notes.txt": b"",
        "p/logo.png": b"",
        "p/Makefile": b"",
    }
    result = overview(files)
    assert [(f["path"], f["kind"], f["title"]) for f in result["files"]] == [
        ("p/LICENSE", "text", None),
        ("p/Makefile", "text", None),
        ("p/a.ipynb", "notebook", None),
        ("p/b.py", "module", "The first line"),
        ("p/c.CSV", "data", None),
        ("p/d.parquet", "data", None),
        ("p/docs/guide.rst", "text", "Guide"),
        ("p/logo.png", "other", None),
        ("p/notes.txt", "text", None),
    ]
    assert result["root"] == "p/"


def test_a_deflated_zip_reads_as_a_stored_one():
    files = sample_files()
    assert analyze_project("s.zip", zip_of(files, zipfile.ZIP_DEFLATED))["files"] == analyze_project("s.zip", zip_of(files))["files"]


# Workbooks


def test_a_workbook_whose_cells_hold_formulas_is_one_to_convert_and_one_without_is_data():
    files = {
        "p/model.xlsx": sales(),
        "p/rates.xlsx": workbook([Sheet("Rates", {"A1": "Region", "B1": "Rate", "A2": "North", "B2": 0.25})]),
        "p/strict.xlsm": workbook([Sheet("Sheet1", {"A1": 2, "A2": F("A1*2", 4)})], strict=True),
        "p/tests/expected.xlsx": sales(),
        "p/old.xls": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",
        "p/broken.xlsx": b"not a zip",
    }
    result = overview(files)
    assert [(f["path"], f["kind"], f["entry"], f["test"], f["issue"]) for f in result["files"]] == [
        ("p/broken.xlsx", "data", False, False, "project.zip/p/broken.xlsx isn't an Excel workbook (.xlsx): it isn't a zip package"),
        ("p/model.xlsx", "workbook", True, False, None),
        ("p/old.xls", "data", False, False, None),
        ("p/rates.xlsx", "data", False, False, None),
        ("p/strict.xlsm", "workbook", True, False, None),
        ("p/tests/expected.xlsx", "workbook", False, True, None),
    ]


def test_a_formula_outside_a_cell_doesn_t_make_a_workbook_one_to_convert():
    # A list validation reading another sheet keeps its range in an <xm:f>, in the sheet's extensions
    validation = (
        '<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">'
        '<x14:dataValidations count="1" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:dataValidation type="list">'
        "<x14:formula1><xm:f>Lists!$A$1:$A$2</xm:f></x14:formula1><xm:sqref>A2</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>"
    )
    plain = workbook([Sheet("Rates", {"A1": "Region", "A2": "North"}), Sheet("Lists", {"A1": "North", "A2": "South"})])
    parts = {}
    with zipfile.ZipFile(io.BytesIO(plain)) as package:
        for info in package.infolist():
            data = package.read(info)
            if info.filename == "xl/worksheets/sheet1.xml":
                data = data.replace(b"</worksheet>", validation.encode() + b"</worksheet>")
            parts[info.filename] = data
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as package:
        for name, data in parts.items():
            package.writestr(name, data)
    assert entry(overview({"p/rates.xlsx": out.getvalue()}), "p/rates.xlsx")["kind"] == "data"


def test_a_workbook_member_reads_as_the_workbook_alone():
    data, alone = book(), book_files()[f"{BOOK}/sales.xlsx"]
    member = f"{BOOK}/sales.xlsx"
    name = f"{BOOK}.zip/{member}"
    analysis = analyze_sheet(f"{BOOK}.zip", data, member)
    assert analysis["source"]["name"] == name
    assert {**analysis, "source": {**analysis["source"], "name": "sales.xlsx"}} == analyze_sheet("sales.xlsx", alone)
    # Its tables are named after the workbook, without its folder, as a workbook alone's are
    tables = sheet_tables(f"{BOOK}.zip", data, member)
    assert [t["path"] for t in tables] == ["sales/Orders.csv"]
    assert tables == sheet_tables("sales.xlsx", alone)
    assert read_sheet(f"{BOOK}.zip", data, ["Inputs!B3"], member) == {**read_sheet("sales.xlsx", alone, ["Inputs!B3"]), "file": name}
    # A workbook in a folder of the zip, as Windows writes its path
    nested = zip_of({"p/books/sales.xlsx": alone})
    assert [t["path"] for t in sheet_tables("p.zip", nested, "p\\books\\sales.xlsx")] == ["sales/Orders.csv"]


def test_a_workbook_member_has_a_workbook_alone_s_bounds(monkeypatch):
    data = book()
    with pytest.raises(AnalysisError, match=r"^sales_book.zip/sales_book/README.md isn't an Excel workbook \(.xlsx or .xlsm\), which is what can be read as a spreadsheet$"):
        analyze_sheet(f"{BOOK}.zip", data, f"{BOOK}/README.md")
    with pytest.raises(AnalysisError, match=r"^sales_book.zip has no file sales_book/missing.xlsx$"):
        read_sheet(f"{BOOK}.zip", data, None, f"{BOOK}/missing.xlsx")
    with pytest.raises(AnalysisError, match=r"^sales_book.zip/sales_book/sales.xlsx has no range Nowhere!A1"):
        read_sheet(f"{BOOK}.zip", data, ["Nowhere!A1"], f"{BOOK}/sales.xlsx")
    # A zip under the size a zip can be, holding a workbook over the size a file can be
    deflated = zip_of({f"{BOOK}/sales.xlsx": book_files()[f"{BOOK}/sales.xlsx"]}, zipfile.ZIP_DEFLATED)
    monkeypatch.setattr(project, "MAX_SIZE", len(deflated))
    with pytest.raises(AnalysisError, match=r"^sales_book.zip/sales_book/sales.xlsx is 0.0 MB, over the 0 MB a file can be$"):
        sheet_tables(f"{BOOK}.zip", deflated, f"{BOOK}/sales.xlsx")


def test_the_command_prints_a_workbook_member_s_analysis(tmp_path, capsys):
    path = tmp_path / f"{BOOK}.zip"
    path.write_bytes(book())
    main([str(path), "--member", f"{BOOK}/sales.xlsx"])
    printed = json.loads(capsys.readouterr().out)
    assert printed["source"]["name"] == f"{BOOK}.zip/{BOOK}/sales.xlsx"
    assert printed["tables"][0]["dataFile"] == "sales/Orders.csv"
