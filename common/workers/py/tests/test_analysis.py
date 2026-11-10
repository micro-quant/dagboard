"""bridge_core.analysis reads notebooks and modules without running them.

- The samples give the expected result beside each, byte for byte, in CPython and in Pyodide: the
  notebooks in analysis/notebooks, saved with outputs from one Jupyter run, and the modules in
  analysis/modules, which ran once too. After changing the analysis, write them again from
  common/workers/py: for f in tests/analysis/notebooks/*.ipynb tests/analysis/modules/*.py; do
  python -m bridge_core.analysis "$f" > "${f%.*}.analysis.json"; done
- The other cases build their notebooks and modules here.
- Every result is checked against common/contracts/ai/code-analysis.json with jsonschema, which
  Pyodide doesn't have, so the check is skipped there.
"""
import json
import pathlib
import sys
import time

import pytest

from bridge_core.analysis import (
    MAX_DEPTH,
    MAX_NESTING,
    AnalysisError,
    analyze,
    magics,
    notebook,
    to_json,
)
from bridge_core.analysis.__main__ import main

HERE = pathlib.Path(__file__).resolve().parent
NOTEBOOKS = HERE / "analysis" / "notebooks"
MODULES = HERE / "analysis" / "modules"
SAMPLES = [*sorted(NOTEBOOKS.glob("*.ipynb")), *sorted(MODULES.glob("*.py"))]
SCHEMA = HERE.parent.parent.parent / "contracts" / "ai" / "code-analysis.json"
PYODIDE = sys.platform == "emscripten"

if PYODIDE:
    VALIDATOR = None
else:
    import jsonschema

    VALIDATOR = jsonschema.Draft202012Validator(json.loads(SCHEMA.read_text()))


def checked(result):
    if VALIDATOR:
        VALIDATOR.validate(result)
    return result


def nb(*cells, major=4, minor=5, metadata=None):
    """A notebook's bytes. Each cell is a source, for a code cell, or a dict of its fields."""
    built = []
    for n, cell in enumerate(cells, start=1):
        cell = {"source": cell} if isinstance(cell, str) else dict(cell)
        cell.setdefault("cell_type", "code")
        cell.setdefault("id", f"c{n}")
        cell.setdefault("metadata", {})
        if cell["cell_type"] == "code":
            cell.setdefault("outputs", [])
            cell.setdefault("execution_count", None)
        built.append(cell)
    if metadata is None:
        metadata = {"kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"}}
    return json.dumps({"nbformat": major, "nbformat_minor": minor, "metadata": metadata, "cells": built}).encode()


def analyse(*cells, **options):
    return checked(analyze("test.ipynb", nb(*cells, **options)))


def analyse_module(source, filename="test.py"):
    return checked(analyze(filename, source.encode()))


def step(result, id):
    return next(s for s in result["steps"] if s["id"] == id)


def codes(result):
    return [(i["code"], i["step"], i["line"]) for i in result["issues"]]


def found(entries, **fields):
    return [e for e in entries if all(e[k] == v for k, v in fields.items())]


@pytest.mark.parametrize("path", SAMPLES, ids=lambda p: p.stem)
def test_a_sample_gives_its_expected_result(path):
    result = checked(analyze(path.name, path.read_bytes()))
    assert to_json(result) == path.with_suffix(".analysis.json").read_text(encoding="utf-8")


def test_the_samples_are_small_and_cover_every_kind():
    assert len(SAMPLES) == 6
    assert all(p.stat().st_size < 200 * 1024 for p in SAMPLES)
    results = [analyze(p.name, p.read_bytes()) for p in SAMPLES]
    kinds = lambda key: {e["kind"] for r in results for e in r[key]}  # noqa: E731
    assert {r["source"]["kind"] for r in results} == {"notebook", "module"}
    assert kinds("parameters") == {"constant", "widget", "path", "env", "argument"}
    assert kinds("outputs") == {"chart", "table", "value", "print", "file"}
    assert {o["chart"] for r in results for o in r["outputs"]} >= {"line", "bar", "scatter", "histogram", "heatmap"}
    assert {i["code"] for r in results for i in r["issues"]} == {
        "parse-error", "unsupported-cell-magic", "unresolved-run", "execution-order", "undefined-name",
        "import-star", "dynamic-code",
    }


@pytest.mark.skipif(PYODIDE, reason="Pyodide has no jsonschema")
def test_the_schema_is_a_valid_json_schema():
    jsonschema.Draft202012Validator.check_schema(json.loads(SCHEMA.read_text()))


def test_the_same_bytes_give_the_same_result():
    path = NOTEBOOKS / "untidy.ipynb"
    assert to_json(analyze(path.name, path.read_bytes())) == to_json(analyze(path.name, bytearray(path.read_bytes())))


def test_the_code_is_not_run(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    result = analyse('open("ran.txt", "w").write("ran")', "import no_such_module\nraise SystemExit(1)")
    assert list(tmp_path.iterdir()) == []
    assert step(result, "c2")["defines"] == ["no_such_module"]


def test_the_command_prints_the_analysis(tmp_path, capsys):
    path = NOTEBOOKS / "sales_report.ipynb"
    main([str(path)])
    assert capsys.readouterr().out == path.with_suffix(".analysis.json").read_text(encoding="utf-8")
    with pytest.raises(SystemExit) as exited:
        main([str(tmp_path / "notes.ipynb")])
    assert "can't read" in str(exited.value)
    (tmp_path / "old.ipynb").write_text('{"nbformat": 3, "nbformat_minor": 0, "worksheets": []}')
    with pytest.raises(SystemExit) as exited:
        main([str(tmp_path / "old.ipynb")])
    assert str(exited.value).startswith("bridge_core.analysis: old.ipynb is in nbformat 3")


# Notebooks it refuses


@pytest.mark.parametrize(
    "filename, data, message",
    [
        ("old.ipynb", nb(major=3, minor=0), "old.ipynb is in nbformat 3, and only nbformat 4 notebooks can be read"),
        (
            "r.ipynb",
            nb("x <- 1", metadata={"kernelspec": {"name": "ir", "display_name": "R", "language": "R"}}),
            "r.ipynb runs on the R kernel, in R, and only Python notebooks can be read",
        ),
        (
            "julia.ipynb",
            nb("x = 1", metadata={"language_info": {"name": "julia", "version": "1.10"}}),
            "julia.ipynb runs on the julia kernel, in julia",
        ),
        ("big.ipynb", b" " * (notebook.MAX_SIZE + 1), "big.ipynb is 20.0 MB, over the 20 MB a notebook can be"),
        ("bad.ipynb", b"{ nope", "bad.ipynb isn't a notebook: it isn't JSON"),
        ("latin.ipynb", b'{"cells": [], "name": "caf\xe9"}', "latin.ipynb isn't a notebook: it isn't JSON"),
        (
            "deep.ipynb",
            b'{"cells": [], "x": ' + b"[" * 100_000 + b"]" * 100_000 + b"}",
            f"deep.ipynb isn't a notebook: its JSON nests more than {notebook.MAX_NESTING} levels deep",
        ),
        ("list.ipynb", b"[]", "list.ipynb isn't a notebook: it has no list of cells"),
        ("cells.ipynb", b'{"nbformat": 4, "nbformat_minor": 5, "cells": [1]}', "its cell 1 isn't an object"),
        ("notes.txt", b"x = 1\n", "notes.txt isn't a Jupyter notebook (.ipynb) or a Python module (.py)"),
        ("big.py", b" " * (notebook.MAX_SIZE + 1), "big.py is 20.0 MB, over the 20 MB a module can be"),
        ("latin.py", b'name = "caf\xe9"\n', "latin.py isn't Python source: it isn't text in UTF-8 or the encoding it declares"),
        ("cookie.py", b"# -*- coding: nope -*-\nx = 1\n", "cookie.py isn't Python source"),
    ],
)
def test_refuses(filename, data, message):
    with pytest.raises(AnalysisError) as raised:
        analyze(filename, data)
    assert message in str(raised.value)


def test_a_notebook_cut_off_inside_a_string_is_refused_at_once():
    # A printed dict in a saved output puts an escaped quote every few bytes, so a file cut off
    # inside it has an unclosed string with hundreds of thousands of them
    printed = json.dumps({f"k{i}": i for i in range(100_000)})
    data = nb({"source": "print(d)", "outputs": [{"output_type": "stream", "name": "stdout", "text": [printed]}]})
    cut = data[: data.index(b"k99990")]
    started = time.monotonic()
    with pytest.raises(AnalysisError) as raised:
        analyze("cut.ipynb", cut)
    assert "cut.ipynb isn't a notebook: it isn't JSON" in str(raised.value)
    assert time.monotonic() - started < 5


@pytest.mark.parametrize(
    "content, deep",
    [
        ('{"x": ' + "[" * (notebook.MAX_NESTING + 1) + '"cut \\" off', True),
        ('{"x": "cut \\" off ' + "[" * (notebook.MAX_NESTING + 1), False),
        ('{"x": "ends in a backslash \\', False),
        ('{"x": "a \\"[\\" quote", "y": ' + "[" * (notebook.MAX_NESTING - 1) + "]" * (notebook.MAX_NESTING - 1) + "}", False),
        ('{"x": "a \\"[\\" quote", "y": ' + "[" * notebook.MAX_NESTING, True),
    ],
)
def test_nesting_counts_brackets_outside_strings_alone(content, deep):
    assert notebook.nests_too_deep(content) is deep


def test_a_file_of_20_mb_is_read():
    data = nb("x = 1")
    data = data[:-1] + b" " * (notebook.MAX_SIZE - len(data)) + data[-1:]
    assert analyze("full.ipynb", data)["source"]["size"] == notebook.MAX_SIZE


# The source and the steps


def test_the_source_names_the_file_and_its_kernel():
    data = nb("x = 1", metadata={
        "kernelspec": {"name": "python3", "display_name": "Python 3 (ipykernel)", "language": "python"},
        "language_info": {"name": "python", "version": "3.13.1"},
    })
    source = checked(analyze("a.ipynb", data))["source"]
    assert source == {
        "kind": "notebook", "name": "a.ipynb", "size": len(data), "sha256": source["sha256"], "nbformat": "4.5",
        "kernel": {"name": "python3", "displayName": "Python 3 (ipykernel)", "language": "python", "languageVersion": "3.13.1"},
    }
    assert len(source["sha256"]) == 64
    assert analyse("x = 1", metadata={})["source"]["kernel"] is None


def test_steps_are_every_cell_with_its_id_lines_count_heading_and_tags():
    result = analyse(
        {"cell_type": "markdown", "source": ["# Report\n", "\n", "Some text"]},
        {"source": "a = 1\nb = 2\n", "execution_count": 3, "metadata": {"tags": ["parameters", 7]}, "id": None},
        {"cell_type": "raw", "source": "%%not read\n", "id": "c1"},
        {"cell_type": "markdown", "source": "Prices\n======\n\n```\n# not a heading\n```\n## Monthly ##"},
        "",
    )
    steps = result["steps"]
    assert [s["id"] for s in steps] == ["c1", "cell-2", "cell-3", "c4", "c5"]
    assert [s["kind"] for s in steps] == ["markdown", "code", "raw", "markdown", "code"]
    assert [s["parsed"] for s in steps] == [False, True, False, False, True]
    assert [s["lines"] for s in steps] == [{"start": 1, "end": n} for n in (3, 2, 1, 7, 1)]
    assert [s["heading"] for s in steps] == ["Report", "Report", "Report", "Monthly", "Monthly"]
    assert steps[1]["executionCount"] == 3 and steps[1]["tags"] == ["parameters"] and steps[1]["file"] == "test.ipynb"
    assert notebook.headings("Prices\n======\nText\n---\n# A #\n    # code\n#no") == ["Prices", "Text", "A"]


# IPython's own syntax


def test_magics_are_blanked_in_place_and_listed():
    source = "\n".join([
        "%matplotlib inline",
        "!ls -l",
        "files = !ls",
        "out = %sx echo hi",
        "df?",
        "??len",
        "%time total = sum([1, 2])",
        "for f in files:",
        "    !echo {f}",
        "%pip install a \\",
        "    b",
        'text = """',
        "%not a magic",
        '"""',
        'msg = ("%d"',
        "       % 3)",
        "x = 1  # what?",
    ])
    cell = magics.blank(source)
    assert cell.code.split("\n") == [
        "", "", "files = ...", "out = ...", "", "", "total = sum([1, 2])", "for f in files:", "    pass", "", "",
        'text = """', "%not a magic", '"""', 'msg = ("%d"', "       % 3)", "x = 1  # what?",
    ]
    assert [(m["line"], m["kind"], m["name"]) for m in cell.magics] == [
        (1, "line-magic", "matplotlib"), (2, "shell", "ls"), (3, "shell", "ls"), (4, "line-magic", "sx"),
        (5, "help", "df"), (6, "help", "len"), (7, "line-magic", "time"), (9, "shell", "echo"), (10, "line-magic", "pip"),
    ]
    assert cell.magics[-1]["text"] == "%pip install a b"
    assert [p["name"] for p in cell.packages] == ["a", "b"]


def test_installs_written_as_calls_list_their_packages():
    # A script exported from a notebook writes !pip and %pip as get_ipython() calls, and
    # JupyterLite installs with micropip or piplite
    result = analyse_module("\n".join([
        "get_ipython().system('pip install yfinance==0.2.40 ta')",
        "get_ipython().run_line_magic('pip', 'install seaborn')",
        "out = get_ipython().getoutput('{sys.executable} -m pip install -q beautifulsoup4')",
        "get_ipython().run_line_magic('matplotlib', 'inline')",
        "import micropip",
        "import piplite as pl",
        "async def setup():",
        "    await micropip.install(['plotly>=5', 'https://example.org/x.whl', name])",
        "    await pl.install(requirements='altair')",
        "other.install('not-this')",
    ]))
    assert [(p["name"], p["spec"], p["manager"], p["line"]) for p in result["imports"]["packages"]] == [
        ("yfinance", "yfinance==0.2.40", "pip", 1), ("ta", "ta", "pip", 1), ("seaborn", "seaborn", "pip", 2),
        ("beautifulsoup4", "beautifulsoup4", "pip", 3), ("plotly", "plotly>=5", "pip", 8), ("altair", "altair", "pip", 9),
    ]


@pytest.mark.parametrize(
    "command, specs",
    [
        ("pip install -q seaborn==0.13.2 'plotly>=5' -r requirements.txt", [("seaborn", "seaborn==0.13.2", "pip"), ("plotly", "plotly>=5", "pip")]),
        ("{sys.executable} -m pip install --upgrade pandas[excel] && echo done", [("pandas", "pandas[excel]", "pip")]),
        ("conda install -y -c conda-forge numpy=1.26", [("numpy", "numpy=1.26", "conda")]),
        ("pip install git+https://example.org/x.git ./local {pkg}", []),
        ("pip list", []),
        ("echo 'unclosed", []),
    ],
)
def test_installs_list_their_packages(command, specs):
    assert [(p["name"], p["spec"], p["manager"]) for p in magics.installs(1, command)] == specs


def test_a_one_line_cell_runs_a_line_magic_by_name():
    # IPython's automagic, as its transform_cell gives: a magic by name, unless something hides it
    assert magics.automagic("pip install seaborn", set()) == "%pip install seaborn"
    assert magics.automagic("\n  cd data\n", set()) == "\n%cd data\n"
    assert magics.automagic("ls -la", set()) == "%ls -la"
    for unchanged, shadowed in [
        ("ls = 3", set()), ("ls, b = 1, 2", set()), ("ls", {"ls"}), ("time", {"time"}), ("pip install a\nimport a", set()),
        ("matplotlib inline\n\n", set()), ("lsx -l", set()), ("os.path", set()), ("%pip install a", set()),
    ]:
        assert magics.automagic(unchanged, shadowed) == unchanged

    result = analyse("pip install yfinance==0.2.40 pandas-ta", "cd data", "import time\nls = []", "ls", "time", "pwd")
    assert [s["parsed"] for s in result["steps"]] == [True, True, True, True, True, True]
    assert [(m["name"], m["text"]) for m in step(result, "c1")["magics"]] == [("pip", "pip install yfinance==0.2.40 pandas-ta")]
    assert [p["spec"] for p in result["imports"]["packages"]] == ["yfinance==0.2.40", "pandas-ta"]
    assert step(result, "c2")["magics"][0]["name"] == "cd"
    # A name the code binds hides the magic: the cell shows its value
    assert step(result, "c4")["uses"] == ["ls"]
    assert step(result, "c5")["uses"] == ["time"]
    assert step(result, "c6")["magics"][0]["name"] == "pwd"
    assert result["issues"] == []


def test_cell_magics():
    result = analyse(
        "\n%%time\nx = 1",
        "%%timeit -n 1\nx * 2",
        "%%capture out --no-stderr\nprint(x)",
        "%%capture\ny = 2",
        "%%bash\necho $HOME",
        "%%writefile helper.py\ndef f():\n    pass",
        "%run helper.py\nf()",
        "out.show()\ny",
    )
    assert [s["parsed"] for s in result["steps"]] == [True, True, True, True, False, False, True, True]
    assert step(result, "c1")["defines"] == ["x"]
    assert step(result, "c3")["defines"] == []
    assert step(result, "c4")["defines"] == ["y"]
    assert step(result, "c8")["uses"] == ["out", "y"]
    assert step(result, "c5")["magics"] == [{"line": 1, "kind": "cell-magic", "name": "bash", "text": "%%bash"}]
    assert codes(result) == [
        ("unsupported-cell-magic", "c5", 1), ("unsupported-cell-magic", "c6", 1), ("unresolved-run", "c7", 1),
    ]
    # %%timeit shows no value, and a %run may define what a later step uses
    assert [o["step"] for o in result["outputs"]] == ["c3", "c7", "c8"]


def test_get_ipython_is_listed_and_not_read():
    result = analyse('get_ipython().run_line_magic("matplotlib", "inline")\nfiles = get_ipython().getoutput("ls")\nfiles')
    assert step(result, "c1")["magics"][1] == {"line": 2, "kind": "kernel", "name": "get_ipython", "text": 'files = get_ipython().getoutput("ls")'}
    assert step(result, "c1")["defines"] == ["files"]
    assert step(result, "c1")["uses"] == []


def test_a_cell_is_cleaned_up_as_ipython_does_first():
    # IPython removes the indent that all of a cell's lines share, and pasted console prompts
    assert magics.clean_up(["", "    if x:", "        y = 1", "  ", "    z = 2"]) == ["", "if x:", "    y = 1", "", "z = 2"]
    assert magics.clean_up(["\tx = 1", "\t\ty = 2"]) == ["x = 1", "\ty = 2"]
    assert magics.clean_up([">>> def f():", "...     return 1", ">>>", ">>> f()"]) == ["def f():", "    return 1", "", "f()"]
    assert magics.clean_up(["In [3]: for i in range(2):", "   ...:     print(i)"]) == ["for i in range(2):", "    print(i)"]
    assert magics.clean_up(["[nav] In [1]: x = 1"]) == ["x = 1"]
    # Code IPython leaves alone stays as it is, a continuation's Ellipsis and a mixed indent too
    unchanged = ["x = ...", "... ", "  ", "s = '>>> a'"]
    assert magics.clean_up(unchanged) == unchanged
    assert magics.clean_up(["  x = 1", "\ty = 2"]) == ["  x = 1", "\ty = 2"]

    result = analyse("    import pandas as pd\n    df = pd.DataFrame()", "df.head()", ">>> x = 1\n>>> x", "In [7]: %time y = x\n   ...: y")
    assert [s["parsed"] for s in result["steps"]] == [True, True, True, True]
    assert result["issues"] == []
    assert step(result, "c1")["defines"] == ["pd", "df"]
    assert step(result, "c4")["defines"] == ["y"]
    assert step(result, "c4")["magics"][0]["name"] == "time"
    assert result["flow"] == [
        {"from": "c1", "to": "c2", "names": ["df"]}, {"from": "c3", "to": "c4", "names": ["x"]},
    ]
    assert [(o["step"], o["line"]) for o in result["outputs"]] == [("c2", 1), ("c3", 2), ("c4", 2)]


# Code that doesn't parse


def test_a_syntax_error_is_an_issue_and_the_rest_is_read():
    result = analyse("x = 1", "def broken(:\n    pass", "%time y = (\n", "print(x)")
    assert result["issues"] == [
        {"code": "parse-error", "message": "SyntaxError: invalid syntax", "step": "c2", "line": 1, "column": 12},
        {"code": "parse-error", "message": "SyntaxError: '(' was never closed", "step": "c3", "line": 1, "column": 5},
    ]
    assert [s["parsed"] for s in result["steps"]] == [True, False, False, True]
    assert result["flow"] == [{"from": "c1", "to": "c4", "names": ["x"]}]


def test_a_lone_surrogate_is_an_issue():
    # A notebook's JSON can escape one, as \ud800, which no text holds
    result = analyse("x = 1", "y = 2\ns = '\ud800'")
    assert result["issues"] == [
        {"code": "parse-error", "message": "The code holds a lone surrogate, which isn't text Python can read", "step": "c2", "line": 2, "column": 6},
    ]


@pytest.mark.parametrize(
    "code, line, column",
    [
        # Parses, and is deeper than the walker reads
        ("x = " + "-" * (MAX_DEPTH + 10) + "1", 1, MAX_DEPTH + 4),
        ("x = (\n" + "  1 +\n" * (MAX_DEPTH * 3) + "  1)", MAX_DEPTH * 2 + 4, 3),
        # Refused before parsing: Pyodide's parser overflows its stack, which stops the runtime
        ("x = " + "-" * 100_000 + "1", 1, MAX_NESTING + 3),
        ("x = " + "+".join(["a"] * 100_000), 1, MAX_NESTING * 2 + 2),
    ],
    ids=["deep", "deep-lines", "parser-stack", "parser-recursion"],
)
def test_code_nested_too_deep_is_an_issue(code, line, column):
    result = analyse(code, "y = 2")
    assert result["issues"] == [
        {"code": "parse-error", "message": "The code nests too deeply to read", "step": "c1", "line": line, "column": column},
    ]
    assert step(result, "c2")["defines"] == ["y"]


def test_long_flat_code_is_read():
    result = analyse(
        "data = [" + ", ".join(str(-i) for i in range(20_000)) + "]",
        'text = "\\"' + "[" * 1000 + '"',
        "options = dict(" + ", ".join(f"k{i}=-{i}" for i in range(MAX_NESTING * 4)) + ")",
    )
    assert result["issues"] == []
    assert [s["defines"] for s in result["steps"]] == [["data"], ["text"], ["options"]]


# Names and flow


def test_defines_uses_and_mutates():
    result = analyse(
        "import pandas as pd\ndf = pd.DataFrame({'a': [1]})\nitems, total, obj = [], 0, object()",
        "\n".join([
            "df['b'] = df['a'] * 2",
            "items.append(3)",
            "total += 1",
            "obj.name = 'x'",
            "df.head()",
            "df.info()",
        ]),
        "df.dropna(inplace=True)\ndel items[0]\nitems.sort()",
        "x = x + 1 if 'x' in dir() else 0\nfor i in range(3):\n    last = i\nwith open('f') as handle:\n    pass",
    )
    assert step(result, "c1")["defines"] == ["pd", "df", "items", "total", "obj"]
    assert step(result, "c2")["uses"] == ["df", "items", "total", "obj"]
    assert step(result, "c2")["mutates"] == ["df", "items", "total", "obj"]
    assert step(result, "c3")["mutates"] == ["df", "items"]
    assert step(result, "c4")["defines"] == ["x", "i", "last", "handle"]
    assert result["flow"] == [
        {"from": "c1", "to": "c2", "names": ["df", "items", "obj", "total"]},
        {"from": "c2", "to": "c3", "names": ["df", "items"]},
    ]


def test_a_cells_last_method_call_is_shown_and_not_a_change():
    result = analyse("df = 1", "df.head()", "df.head()\nz = 1", "lst = []\nlst.append(1)", "df.append(2)", "df.fit(1)\nz = 1")
    assert step(result, "c2")["mutates"] == [] and found(result["outputs"], step="c2")
    assert step(result, "c3")["mutates"] == [] and not found(result["outputs"], step="c3")
    assert step(result, "c6")["mutates"] == ["df"]
    assert step(result, "c4")["mutates"] == []
    assert step(result, "c5")["mutates"] == ["df"] and not found(result["outputs"], step="c5")


def test_function_bodies_are_read_where_they_are_called():
    result = analyse(
        "def scale(v):\n    return v * factor + offset()\n\ndef offset():\n    return base",
        "class Model:\n    size = width\n    def fit(self):\n        return depth",
        "factor, base, width, depth = 2, 3, 4, 5",
        "print(scale(1))",
        "m = Model()\nvalues = list(map(scale, [1, 2]))",
        "def later():\n    global counter\n    counter = 1\n\nlater()",
        "counter",
    )
    assert step(result, "c1")["uses"] == []
    assert step(result, "c4")["uses"] == ["scale", "base", "factor", "offset"]
    assert step(result, "c5")["uses"] == ["Model", "depth", "width", "scale", "base", "factor", "offset"]
    assert step(result, "c6")["mutates"] == [] and step(result, "c6")["defines"] == ["later", "counter"]
    assert {"from": "c6", "to": "c7", "names": ["counter"]} in result["flow"]


def test_lambdas_and_comprehensions_read_where_they_are_written():
    result = analyse("rate = 2\nxs = [1]", "ys = [x * rate for x in xs if x]\nf = lambda v, k=rate: v + offset\nd = {k: v for k, v in []}")
    assert step(result, "c2")["uses"] == ["rate", "xs", "offset"]
    assert step(result, "c2")["defines"] == ["ys", "f", "d"]


def test_a_walrus_in_a_comprehension_binds_in_the_scope_around_it():
    result = analyse(
        "import re\nlines = ['a1', 'b2']\npattern = re.compile(r'\\d')",
        "if any((m := pattern.search(l)) for l in lines):\n    print(m.group(0))",
        "print(m)",
        "def first(xs):\n    if any((hit := x) > 1 for x in xs):\n        return hit\n    return [[(y := x) for _ in xs] for x in xs], y",
        "first([1])",
    )
    assert step(result, "c2")["defines"] == ["m"]
    assert step(result, "c2")["uses"] == ["lines", "pattern"]
    assert {"from": "c2", "to": "c3", "names": ["m"]} in result["flow"]
    assert step(result, "c4")["defines"] == ["first"]
    assert step(result, "c5")["uses"] == ["first"]
    assert result["issues"] == []


def test_builtins_and_ipython_names_are_not_uses_unless_a_step_binds_them():
    result = analyse("print(len([1]), display, _, _3, Out)", "sum = 0", "print(sum)")
    assert step(result, "c1")["uses"] == []
    assert step(result, "c3")["uses"] == ["sum"]
    assert result["issues"] == []


# Issues


def test_names_used_before_any_step_defines_them():
    result = analyse("print(a)", "a = 1", "print(b)\nb = 2", "print(c)", "from os import *", "print(d)", "print(a, b)")
    assert [(i["step"], i["message"], i["line"], i["column"]) for i in result["issues"] if i["code"] == "undefined-name"] == [
        ("c1", "a is used before any step defines it: step c2 does, later", 1, 7),
        ("c3", "b is used before this step defines it", 1, 7),
        ("c4", "c is used, and no step defines it", 1, 7),
    ]
    assert codes(result)[-1] == ("import-star", "c5", 1)


def test_names_used_through_a_function_name_it():
    result = analyse("def f():\n    return rate", "f()", "rate = 1")
    assert result["issues"][0]["message"] == "rate is used (through f) before any step defines it: step c3 does, later"


def test_annotations_are_not_uses():
    result = analyse_module(
        "\n".join([
            "from __future__ import annotations",
            "import pandas as pd",
            "",
            "def summarize(df: pd.DataFrame) -> Report:",
            "    total: Total = len(df)",
            "    return Report(total)",
            "",
            "class Report:",
            "    rows: Rows",
            "    def __init__(self, rows: int):",
            "        self.rows = rows",
            "",
            "limit: Limit = 3",
            "",
            "if __name__ == '__main__':",
            "    print(summarize(pd.DataFrame()).rows)",
        ])
    )
    assert step(result, "function-summarize")["uses"] == []
    assert step(result, "class-Report")["uses"] == []
    assert step(result, "main")["uses"] == ["summarize", "Report", "pd"]
    assert result["issues"] == []


def test_type_parameters_are_bound_in_their_own_scope():
    result = analyse(
        "\n".join([
            "class Box[T]:",
            "    def __init__(self, item: T):",
            "        self.item = item",
            "    def kind(self):",
            "        return T",
            "type Pair[K] = tuple[K, K, Later]",
            "class Sub[U](Box[U], metaclass=Meta):",
            "    pass",
            "def ident[V: Bound](x: V) -> V:",
            "    return x",
        ]),
        "b = Box(1)\np = Pair",
        "Later = Meta = Bound = int",
    )
    assert step(result, "c1")["defines"] == ["Box", "Pair", "Sub", "ident"]
    assert step(result, "c1")["uses"] == ["Meta"]
    assert step(result, "c2")["uses"] == ["Box", "Pair", "Later"]
    assert [i["message"] for i in result["issues"]] == [
        "Meta is used before any step defines it: step c3 does, later",
        "Later is used (through Pair) before any step defines it: step c3 does, later",
    ]

def test_execution_counts_out_of_order():
    result = analyse(
        {"source": "a = 1", "execution_count": 2},
        {"source": "b = 1", "execution_count": 1},
        {"source": "c = 1", "execution_count": None},
        {"source": "d = 1", "execution_count": 5},
        {"source": "e = 1", "execution_count": 3},
    )
    assert [(i["step"], i["message"]) for i in result["issues"]] == [
        ("c2", "This cell ran as In [1], after a cell above it ran as In [2]"),
        ("c5", "This cell ran as In [3], after a cell above it ran as In [5]"),
    ]


def test_dynamic_code():
    result = analyse('exec("x = 1")\ny = eval("2")\nn = globals()\ndef f():\n    return eval("3")', "eval = len\neval('ok')")
    assert codes(result) == [("dynamic-code", "c1", 1), ("dynamic-code", "c1", 2), ("dynamic-code", "c1", 3), ("dynamic-code", "c1", 5)]


# Parameters


def test_literals_bound_once_and_read_by_another_step_are_parameters():
    result = analyse(
        "import datetime\nfrom datetime import date\nimport pandas as pd",
        "\n".join([
            "rate = 0.5",
            "MAX_ROWS = 100",
            "label = 'x'",
            "start, end = '2024-01-01', '2024-03-31'",
            "PERIOD = ['2024-01-01', '2024-06-30']",
            "TICKERS = ('AAA', 'BBB')",
            "when = datetime.date(2024, 5, 1)",
            "stamp = pd.Timestamp('2024-05-01 10:30')",
            "first = date(2024, 1, 31)",
            "settings = {'a': 1}",
            "unused = 1",
            "changed = 1",
            "rebound = 1",
            "nothing = None",
            "big = '" + "x" * 3000 + "'",
            "flag = True",
        ]),
        "rebound = 2\nchanged += 1",
        "print(rate, MAX_ROWS, label, start, end, PERIOD, TICKERS, when, stamp, first, settings, changed, rebound, nothing, big, flag)",
    )
    parameters = [(p["name"], p["value"], p["valueType"], p["input"]) for p in result["parameters"]]
    assert parameters == [
        ("MAX_ROWS", 100, "int", "integer"),
        ("PERIOD", ["2024-01-01", "2024-06-30"], "list", "date-range"),
        ("TICKERS", ["AAA", "BBB"], "tuple", "multi-choice"),
        ("rate", 0.5, "float", "number"),
        ("label", "x", "str", "text"),
        ("start", "2024-01-01", "str", "date"),
        ("end", "2024-03-31", "str", "date"),
        ("when", "2024-05-01", "date", "date"),
        ("stamp", "2024-05-01 10:30", "datetime", "date"),
        ("first", "2024-01-31", "date", "date"),
        ("settings", {"a": 1}, "dict", None),
        ("flag", True, "bool", "boolean"),
    ]
    assert {p["kind"] for p in result["parameters"]} == {"constant"}
    assert found(result["parameters"], name="rate")[0]["line"] == 1


def test_a_cell_tagged_parameters_comes_first_with_its_unread_literals():
    result = analyse("A_FIRST = 1\nprint(A_FIRST)", {"source": "unread = 'x'\nalso = -2.5", "metadata": {"tags": ["parameters"]}})
    assert [(p["name"], p["step"]) for p in result["parameters"]] == [("unread", "c2"), ("also", "c2")]
    assert found(result["parameters"], name="also")[0]["value"] == -2.5


def test_widgets_are_parameters():
    result = analyse(
        "import ipywidgets as widgets\nfrom ipywidgets import interact, fixed, Checkbox",
        "\n".join([
            "n = widgets.IntSlider(value=5, min=0, max=10, layout=widgets.Layout(width='50%'))",
            "kind = widgets.Dropdown(options=['a', 'b'], description=title)",
            "flag = Checkbox(value=False)",
            "pick = widgets.SelectMultiple(options=['x', 'y'])",
            "upload = widgets.FileUpload(accept='.csv')",
            "span = widgets.IntRangeSlider(value=[2, 4])",
        ]),
        "def f(x, y=(0.0, 1.0, 0.1), z='hello', w=fixed(3)):\n    return x\n\ninteract(f, x=10)\ninteract(f, s=['a', 'b'], m={'one': 1}, k=widgets.Text(value='t'));",
        "interact(f)",
        "@interact\ndef g(on=True, size=3):\n    return on",
    )
    parameters = [(p["name"], p["call"], p["value"], p["input"], p["options"]) for p in result["parameters"]]
    assert parameters == [
        ("n", "widgets.IntSlider", 5, "integer", {"min": 0, "max": 10}),
        ("kind", "widgets.Dropdown", None, "choice", {"options": ["a", "b"]}),
        ("flag", "Checkbox", False, "boolean", None),
        ("pick", "widgets.SelectMultiple", None, "multi-choice", {"options": ["x", "y"]}),
        ("upload", "widgets.FileUpload", None, "file", {"accept": ".csv"}),
        ("span", "widgets.IntRangeSlider", [2, 4], None, None),
        ("x", "interact", 10, "integer", None),
        ("s", "interact", None, "choice", {"options": ["a", "b"]}),
        ("m", "interact", None, "choice", {"options": ["one"]}),
        ("k", "widgets.Text", "t", "text", None),
        ("y", "interact", None, "number", {"min": 0.0, "max": 1.0, "step": 0.1}),
        ("z", "interact", "hello", "text", None),
        ("on", "interact", True, "boolean", None),
        ("size", "interact", 3, "integer", None),
    ]
    assert {p["kind"] for p in result["parameters"]} == {"widget"}
    assert result["outputs"] == []


def test_paths_urls_and_environment_variables_are_parameters():
    result = analyse(
        "import os\nimport pandas as pd\nfrom pathlib import Path\nfrom os import getenv",
        "\n".join([
            "DATA = 'data/sales.csv'",
            "FEED = 'https://example.org/feed.csv'",
            "frame = pd.read_csv(DATA)",
            "remote = pd.read_csv(FEED)",
            "sheet = pd.read_excel(io='book.xlsx', sheet_name=0)",
            "folder = Path('outputs')",
            "with open('notes.txt') as f:\n    text = f.read()",
            "page = fetch('https://example.org/page', timeout=5)",
            "key = os.environ['API_KEY']",
            "region = os.environ.get('REGION', 'eu')",
            "level = getenv('LEVEL', default=3)",
            "again = os.getenv('REGION')",
            "dynamic = pd.read_csv(folder / 'x.csv')",
        ]),
    )
    parameters = [(p["name"], p["kind"], p["call"], p["value"], p["input"]) for p in result["parameters"]]
    assert parameters == [
        ("DATA", "path", "pd.read_csv", "data/sales.csv", "file"),
        ("FEED", "url", "pd.read_csv", "https://example.org/feed.csv", "text"),
        (None, "path", "pd.read_excel", "book.xlsx", "file"),
        (None, "path", "Path", "outputs", "file"),
        (None, "path", "open", "notes.txt", "file"),
        (None, "url", "fetch", "https://example.org/page", "text"),
        ("API_KEY", "env", "os.environ", None, "text"),
        ("REGION", "env", "os.environ.get", "eu", "text"),
        ("LEVEL", "env", "getenv", 3, "text"),
    ]


# Outputs


def test_charts_with_their_names_and_kinds():
    result = analyse(
        "\n".join([
            "import matplotlib.pyplot as plt",
            "import seaborn as sns",
            "import plotly.express as px",
            "import plotly.graph_objects as go",
            "fig, ax = plt.subplots()",
        ]),
        "\n".join([
            "plt.plot(x, y)",
            "ax.bar(labels, heights)",
            "df.plot()",
            "df.plot(kind='scatter', x='a', y='b')",
            "df['a'].plot.hist(bins=5)",
            "df.boxplot()",
            "sns.heatmap(grid, ax=ax)",
            "sns.relplot(data=df, kind='line')",
            "sns.catplot(data=df, kind='violin')",
            "sns.pairplot(df)",
            "px.pie(df, names='a')",
            "px.area(df)",
            "go.Figure([go.Scatter(x=a, y=b), go.Scatter(x=a, y=b, mode='markers'), go.Candlestick(x=a)])",
            "plt.show()",
            "fig.show()",
            "ax",
        ]),
    )
    charts = [(o["line"], o["call"], o["names"], o["chart"]) for o in result["outputs"]]
    assert charts == [
        (1, "plt.plot", ["x", "y"], "line"),
        (2, "ax.bar", ["labels", "heights"], "bar"),
        (3, "df.plot", ["df"], "line"),
        (4, "df.plot", ["df"], "scatter"),
        (5, "df['a'].plot.hist", ["df"], "histogram"),
        (6, "df.boxplot", ["df"], "box"),
        (7, "sns.heatmap", ["grid"], "heatmap"),
        (8, "sns.relplot", ["df"], "line"),
        (9, "sns.catplot", ["df"], "box"),
        (10, "sns.pairplot", ["df"], "other"),
        (11, "px.pie", ["df"], "pie"),
        (12, "px.area", ["df"], "area"),
        (13, "go.Scatter", ["a", "b"], "line"),
        (13, "go.Scatter", ["a", "b"], "scatter"),
        (13, "go.Candlestick", ["a"], "other"),
    ]
    assert {o["kind"] for o in result["outputs"]} == {"chart"}


def test_displayed_tables_and_values():
    shown = {"output_type": "execute_result", "execution_count": 1, "metadata": {}, "data": {"text/plain": "x", "text/html": "<div><table></table></div>"}}
    result = analyse(
        "import pandas as pd\nfrom IPython.display import display as show\ndf = pd.read_csv('a.csv')\nn = 3",
        "df.describe()",
        "df['a'].sum()",
        "df.groupby('k')['a'].sum()",
        "df.shape",
        {"source": "something", "outputs": [shown]},
        "n;",
        "display(df, n)\nshow(n)",
        "'just text'",
    )
    assert [(o["step"], o["kind"], o["call"], o["names"]) for o in result["outputs"]] == [
        ("c2", "table", None, ["df"]),
        ("c3", "value", None, ["df"]),
        ("c4", "table", None, ["df"]),
        ("c5", "value", None, ["df"]),
        ("c6", "table", None, ["something"]),
        ("c8", "table", "display", ["df", "n"]),
        ("c8", "value", "show", ["n"]),
    ]


def test_loc_and_iloc_select_tables_and_at_and_iat_values():
    result = analyse(
        "import pandas as pd\ndf = pd.read_csv('prices.csv')",
        "df.loc[df['close'] > 100]",
        "recent = df.iloc[-30:]",
        "recent.head()",
        "df.loc[:, ['date', 'close']].sort_values('date')",
        "df[df['close'] > 100]",
        "by = df.set_index('date')\nby.loc['2024']",
        "df.at[0, 'close']",
        "df.iat[0, 1]",
    )
    assert [(o["step"], o["kind"], o["names"]) for o in result["outputs"]] == [
        ("c2", "table", ["df"]),
        ("c4", "table", ["recent"]),
        ("c5", "table", ["df"]),
        ("c6", "table", ["df"]),
        ("c7", "table", ["by"]),
        ("c8", "value", ["df"]),
        ("c9", "value", ["df"]),
    ]

def test_prints_and_file_writes():
    result = analyse(
        "import numpy as np\nimport matplotlib.pyplot as plt\nfrom pathlib import Path",
        "\n".join([
            "print(f'{total} rows', sep='')",
            "df.to_csv('out.csv', index=False)",
            "df.to_json()",
            "plt.savefig('chart.png')",
            "np.save('arr.npy', arr)",
            "with open(target, 'w') as f:\n    f.write(text)",
            "Path('notes.txt').write_text(text)",
        ]),
    )
    assert [(o["kind"], o["call"], o["names"], o["path"]) for o in result["outputs"]] == [
        ("print", "print", ["total"], None),
        ("file", "df.to_csv", ["df"], "out.csv"),
        ("file", "plt.savefig", [], "chart.png"),
        ("file", "np.save", ["arr"], "arr.npy"),
        ("file", "open", [], None),
        ("file", "Path('notes.txt').write_text", ["text"], "notes.txt"),
    ]
    assert result["parameters"] == []


# Imports


def test_imports_and_packages():
    result = analyse(
        "import os, numpy as np\nimport matplotlib.pyplot\nfrom . import local\nfrom pandas import read_csv as rc, DataFrame\ndef f():\n    import json",
        "%pip install requests==2.32\n!pip install -q tqdm",
    )
    assert [(m["module"], m["name"], m["alias"], m["line"]) for m in result["imports"]["modules"]] == [
        ("os", None, None, 1), ("numpy", None, "np", 1), ("matplotlib.pyplot", None, None, 2), (".", "local", None, 3),
        ("pandas", "read_csv", "rc", 4), ("pandas", "DataFrame", None, 4), ("json", None, None, 6),
    ]
    assert step(result, "c1")["defines"] == ["os", "np", "matplotlib", "local", "rc", "DataFrame", "f"]
    assert result["imports"]["packages"] == [
        {"name": "requests", "spec": "requests==2.32", "manager": "pip", "line": 1, "step": "c2"},
        {"name": "tqdm", "spec": "tqdm", "manager": "pip", "line": 2, "step": "c2"},
    ]


# Saved outputs


def test_saved_outputs_keep_text_and_describe_other_data():
    png = bytes(range(256)) * 4
    import base64
    import hashlib

    outputs = [
        {"output_type": "stream", "name": "stdout", "text": ["a\n", "b\n"]},
        {"output_type": "stream", "name": "stderr", "text": "é" * 1500},
        {
            "output_type": "display_data", "metadata": {},
            "data": {"image/png": base64.encodebytes(png).decode(), "text/plain": "<Figure>", "application/vnd.plotly.v1+json": {"b": 1, "a": [1]}},
        },
        {"output_type": "execute_result", "execution_count": 2, "metadata": {}, "data": {"text/html": ["<b>", "x</b>"]}},
        {"output_type": "error", "ename": "ValueError", "evalue": "bad", "traceback": ["..."]},
        {"output_type": "unknown"},
    ]
    result = analyse({"source": "x", "outputs": outputs}, "y")
    assert len(result["savedOutputs"]) == 1
    saved = result["savedOutputs"][0]
    assert saved["step"] == "c1"
    stdout, stderr, display, shown, error = saved["outputs"]
    assert stdout == {"kind": "stream", "name": "stdout", "text": "a\nb\n", "truncated": False, "data": []}
    assert stderr["truncated"] and stderr["text"] == "é" * 1024
    assert display["text"] == "<Figure>"
    assert display["data"] == [
        {"mime": "application/vnd.plotly.v1+json", "size": 15, "sha256": hashlib.sha256(b'{"a":[1],"b":1}').hexdigest()},
        {"mime": "image/png", "size": len(png), "sha256": hashlib.sha256(png).hexdigest()},
    ]
    assert shown == {"kind": "result", "name": None, "text": None, "truncated": False, "data": [{"mime": "text/html", "size": 8, "sha256": hashlib.sha256(b"<b>x</b>").hexdigest()}]}
    assert error == {"kind": "error", "name": "ValueError", "text": "bad", "truncated": False, "data": []}


# Modules


def test_a_module_s_steps_are_its_top_level_code():
    result = analyse_module("\n".join([
        '"""A module."""',
        "import functools",
        "",
        "LIMIT = 3",
        "items = []",
        "",
        "@functools.cache",
        "def scale(x):",
        "    return x * LIMIT",
        "",
        "class Box:",
        "    pass",
        "",
        "def scale(x):",
        "    return x",
        "total = scale(2)",
        "total",
        "items.append(total)",
        "if __name__ == '__main__':",
        "    print(total)",
        "",
    ]))
    steps = result["steps"]
    assert [(s["id"], s["lines"]["start"], s["lines"]["end"]) for s in steps] == [
        ("lines-1-5", 1, 5), ("function-scale", 7, 9), ("class-Box", 11, 12), ("function-scale-2", 14, 15),
        ("lines-16-18", 16, 18), ("main", 19, 20),
    ]
    assert {(s["kind"], s["parsed"], s["executionCount"], s["heading"], s["file"]) for s in steps} == {("code", True, None, None, "test.py")}
    assert {k: v for k, v in result["source"].items() if k not in ("size", "sha256")} == {
        "kind": "module", "name": "test.py", "nbformat": None, "kernel": None,
    }
    # A module shows no value, so its last method call is a change; the second scale reads no LIMIT
    assert (step(result, "lines-16-18")["uses"], step(result, "lines-16-18")["mutates"]) == (["scale", "items"], ["items"])
    assert [(f["from"], f["to"], f["names"]) for f in result["flow"]] == [
        ("lines-1-5", "function-scale", ["functools"]),
        ("lines-1-5", "lines-16-18", ["items"]),
        ("function-scale-2", "lines-16-18", ["scale"]),
        ("lines-16-18", "main", ["total"]),
    ]
    assert [(o["step"], o["kind"], o["line"]) for o in result["outputs"]] == [("main", "print", 20)]
    assert result["parameters"] == [] and result["savedOutputs"] == [] and result["issues"] == []


def test_a_module_that_doesn_t_parse_is_one_step():
    result = analyse_module("x = 1\ndef broken(:\n    pass\n")
    assert [(s["id"], s["lines"], s["parsed"]) for s in result["steps"]] == [("module", {"start": 1, "end": 3}, False)]
    assert codes(result) == [("parse-error", "module", 2)]
    deep = analyse_module("y = 1\nx = " + "-" * 100_000 + "1\n")
    assert deep["issues"] == [
        {"code": "parse-error", "message": "The code nests too deeply to read", "step": "module", "line": 2, "column": MAX_NESTING + 3},
    ]


def test_a_module_s_cells_are_its_steps():
    result = analyse_module("\n".join([
        "import os",
        "",
        "# %% [markdown]",
        "# # Loading",
        "",
        '# %% tags=["parameters"]',
        "PATH = 'data.csv'",
        "",
        "#%% Read it",
        "%matplotlib inline",
        "!pip install pandas",
        "import pandas as pd",
        "frame = pd.read_csv(PATH)",
        "frame",
        "# %%",
        "%%time",
        "rows = len(frame)",
        "# %% [raw]",
        "not python",
        "# %%",
        "broken(",
        "# %%% isn't a marker",
        "",
    ]))
    steps = result["steps"]
    assert [(s["id"], s["kind"], s["lines"]["start"], s["lines"]["end"], s["parsed"]) for s in steps] == [
        ("cell-1", "code", 1, 1, True), ("cell-2", "markdown", 3, 4, False), ("cell-3", "code", 6, 7, True),
        ("cell-4", "code", 9, 14, True), ("cell-5", "code", 15, 17, True), ("cell-6", "raw", 18, 19, False),
        ("cell-7", "code", 20, 22, False),
    ]
    assert [s["heading"] for s in steps] == [None, "Loading", "Loading", "Read it", "Loading", "Loading", "Loading"]
    assert [s["tags"] for s in steps][2] == ["parameters"]
    # Lines are the file's
    assert [(m["line"], m["name"]) for m in step(result, "cell-4")["magics"]] == [(10, "matplotlib"), (11, "pip")]
    assert step(result, "cell-5")["magics"][0]["line"] == 16
    assert [(p["name"], p["step"], p["line"]) for p in result["imports"]["packages"]] == [("pandas", "cell-4", 11)]
    assert [(p["name"], p["kind"], p["line"]) for p in result["parameters"]] == [("PATH", "path", 7)]
    assert [(o["step"], o["kind"], o["line"]) for o in result["outputs"]] == [("cell-4", "table", 14)]
    assert codes(result) == [("parse-error", "cell-7", 21)]
    assert step(result, "cell-5")["uses"] == ["frame"]


def test_command_line_arguments_are_parameters():
    result = analyse_module("\n".join([
        "import argparse, sys",
        "from argparse import BooleanOptionalAction",
        "from datetime import date",
        "from sys import argv",
        "WINDOW = 5",
        "parser = argparse.ArgumentParser()",
        "parser.add_argument('path')",
        "parser.add_argument('-w', '--window-size', type=int, default=WINDOW)",
        "parser.add_argument('--rate', type=float, required=True, help='https://example.org/rates')",
        "parser.add_argument('--day', type=date.fromisoformat)",
        "parser.add_argument('--mode', choices=['fast', 'slow'], default='fast')",
        "parser.add_argument('--tag', action='append', choices=['a', 'b'], dest='tags')",
        "parser.add_argument('-v', action='count', default=0)",
        "parser.add_argument('--dry', action='store_false')",
        "parser.add_argument('--color', action=BooleanOptionalAction, default=True)",
        "parser.add_argument('--version', action='version', version='1.0')",
        "parser.add_argument(*names)",
        "first = sys.argv[1]",
        "count = int(sys.argv[2])",
        "source = argv[3]",
        "again = sys.argv[1]",
        "script = sys.argv[0]",
    ]))
    assert [(p["name"], p["call"], p["value"], p["input"]) for p in result["parameters"]] == [
        ("path", "parser.add_argument", None, "text"),
        ("window_size", "parser.add_argument", 5, "integer"),
        ("rate", "parser.add_argument", None, "number"),
        ("day", "parser.add_argument", None, "date"),
        ("mode", "parser.add_argument", "fast", "choice"),
        ("tags", "parser.add_argument", None, "multi-choice"),
        ("v", "parser.add_argument", 0, "integer"),
        ("dry", "parser.add_argument", True, "boolean"),
        ("color", "parser.add_argument", True, "boolean"),
        ("first", "sys.argv", None, "text"),
        ("count", "sys.argv", None, "integer"),
        ("source", "sys.argv", None, "text"),
    ]
    assert {p["kind"] for p in result["parameters"]} == {"argument"}
    options = {p["name"]: p["options"] for p in result["parameters"]}
    assert options["window_size"] == {"flags": ["-w", "--window-size"], "type": "int"}
    assert options["rate"] == {"flags": ["--rate"], "help": "https://example.org/rates", "required": True, "type": "float"}
    assert options["count"] == {"position": 2}
    # Without argparse, add_argument is any method
    assert analyse_module("parser.add_argument('--x', default=1)")["parameters"] == []


def test_a_module_reads_its_declared_encoding_and_line_breaks():
    data = "# -*- coding: latin-1 -*-\r\nname = 'café'\r\nprint(name)\r\n".encode("latin-1")
    result = checked(analyze("old.py", data))
    assert result["source"]["size"] == len(data)
    assert [(s["id"], s["defines"]) for s in result["steps"]] == [("lines-2-3", ["name"])]
    assert analyze("bom.py", b"\xef\xbb\xbfx = 1\n")["steps"][0]["defines"] == ["x"]
    assert analyse_module("# only a comment\n")["steps"] == []
