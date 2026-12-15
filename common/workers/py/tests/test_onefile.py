"""split_module and join_module: one module as a dagboard's bricks and plan, read without running
it, and the plan written back as a module. The samples are in tests/analysis/onefile, each module
with its expected split, or the refusal it gets; sales.join.json is the plan of the dagboard built
from sales.py, as the app gives it to join_module, and sales.joined.py the module it writes."""

import json
from pathlib import Path

import pytest

from bridge_core.analysis import AnalysisError, join_module, split_module, to_json
from bridge_core.analysis.onefile import ACCEPTS

ONEFILE = Path(__file__).parent / "analysis" / "onefile"
SAMPLES = sorted(p for p in ONEFILE.glob("*.py") if not p.name.endswith(".joined.py"))


def split(text: str) -> dict:
    return split_module("module.py", text.encode())


def refusal(text: str) -> str:
    with pytest.raises(AnalysisError) as raised:
        split(text)
    message = str(raised.value)
    assert message.startswith("The module can't become a dagboard:\n- line ")
    assert message.endswith("\n" + ACCEPTS)
    return message


HEAD = "from dagboard import brick, number, select, tab\n\n\n@brick\ndef total(x: float = 2.0) -> float:\n    \"\"\"Twice x.\"\"\"\n    return 2 * x\n\n\n"


@pytest.mark.parametrize("path", SAMPLES, ids=lambda p: p.stem)
def test_a_sample_gives_its_expected_split_or_refusal(path):
    expected = path.with_suffix(".split.json")
    if expected.exists():
        assert to_json(split_module(path.name, path.read_bytes())) == expected.read_text(encoding="utf-8")
    else:
        with pytest.raises(AnalysisError) as raised:
            split_module(path.name, path.read_bytes())
        assert str(raised.value) + "\n" == path.with_suffix(".error.txt").read_text(encoding="utf-8")


def test_the_sales_sample_gives_four_bricks_and_a_dagboard_of_an_input_two_numbers_and_a_line_chart():
    result = split_module("sales.py", (ONEFILE / "sales.py").read_bytes())
    assert [b["name"] for b in result["bricks"]] == ["sales", "regions", "totals", "daily"]
    assert [n.get("brick") or n.get("widget") for n in result["nodes"]] == ["regions", "select", "sales", "totals", "number", "number", "daily", "line_chart"]
    assert result["tabs"] == [{"name": "Sales", "line": 47, "items": [5, 6, 8]}]
    totals = result["bricks"][2]
    assert totals["parameters"] == [{"name": "sales", "annotation": "pd.DataFrame"}, {"name": "region", "annotation": "str", "default": "all"}]
    assert totals["outputs"] == ["units", "revenue"]


def test_a_bricks_code_imports_with_its_defaults_as_fixtures_and_its_typed_dict_as_outputs():
    pytest.importorskip("pandas")
    from bridge_core.importer import import_code

    result = split_module("sales.py", (ONEFILE / "sales.py").read_bytes())
    totals = next(b for b in result["bricks"] if b["name"] == "totals")
    module, meta = import_code(totals["code"])
    assert module.input_fixtures == {"region": "all"}
    assert [i.name for i in meta.inputs] == ["sales", "region"]
    assert [o.name for o in meta.outputs] == ["units", "revenue"]
    sales = next(b for b in result["bricks"] if b["name"] == "sales")
    assert "input_fixtures" not in sales["code"]
    assert sales["code"].startswith('import pandas as pd\n\nSALES_CSV = "data/sales/sales.csv"\n\n\ndef handle() -> pd.DataFrame:')


def test_a_brick_takes_only_the_imports_constants_and_helpers_it_reads():
    result = split(
        "import math\nimport os\n\nfrom dagboard import brick, number\n\nRATE = 0.5\nOTHER = 3\n\n\n"
        "def unused():\n    return os.getcwd()\n\n\n"
        "@brick\ndef area(r: float = 1.0) -> float:\n    \"\"\"The area.\"\"\"\n    return math.pi * r * r * RATE\n\n\nnumber(\"Area\", area)\n"
    )
    code = result["bricks"][0]["code"]
    assert code == (
        "import math\n\nRATE = 0.5\n\n\ndef handle(r: float = 1.0) -> float:\n    \"\"\"The area.\"\"\"\n    return math.pi * r * r * RATE\n\n\n"
        "# Example Fixtures\ninput_fixtures = {\"r\": 1.0}\n"
    )


def test_the_module_is_never_run(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    text = (
        "import no_such_package\nfrom dagboard import brick, number\n\n\n"
        "@brick\ndef ran() -> float:\n    \"\"\"Writes a file when it runs.\"\"\"\n    open('ran', 'w').write('x')\n    return no_such_package.x\n\n\n"
        "number(\"Ran\", ran)\n"
    )
    assert [b["name"] for b in split(text)["bricks"]] == ["ran"]
    assert not (tmp_path / "ran").exists()


def test_a_dagboard_imported_as_a_module_reads_the_same():
    plain = split(HEAD + 'number("Total", total(3.0))\n')
    aliased = split(HEAD.replace("from dagboard import brick, number, select, tab", "import dagboard as db").replace("@brick", "@db.brick") + 'db.number("Total", total(3.0))\n')
    strip = lambda result: [{k: v for k, v in n.items() if k != "line"} for n in result["nodes"]]  # noqa: E731
    assert strip(aliased) == strip(plain)
    assert strip(plain) == [
        {"id": 1, "brick": "total", "args": {"x": {"literal": 3.0}}},
        {"id": 2, "widget": "number", "args": [{"literal": "Total"}, {"node": 1, "output": None}], "kwargs": {}},
    ]


def test_a_name_assigned_once_is_one_node_however_many_calls_read_it():
    result = split(HEAD + 'x = select("X", options=["1"])\nt = total(x)\nnumber("A", t)\nnumber("B", t)\n')
    assert [n.get("var") for n in result["nodes"]] == ["x", "t", None, None]
    assert result["nodes"][2]["args"][1] == result["nodes"][3]["args"][1] == {"node": 2, "output": None}


@pytest.mark.parametrize(
    ("layout", "line", "problem"),
    [
        ('for n in range(3):\n    number("N", total(n))\n', 10, "a for loop can't become a node: put it inside a @brick function"),
        ('print(total)\n', 10, "`print(...)` is neither a @brick function nor a widget imported from dagboard"),
        ('number("T", total())\nnumber("U", helper(1))\n', 11, "`helper(...)` is neither a @brick function nor a widget imported from dagboard"),
        ('number("T", total(y=1))\n', 10, "total has no parameter y"),
        ('number("T", total(1, 2))\n', 10, "total takes 1 positional arguments, not 2"),
        ('number("T", total(len("ab")))\n', 10, "`len(...)` is neither a @brick function nor a widget imported from dagboard"),
        ('tab("T", total())\n', 10, "tab holds widgets, and `total()` isn't one"),
        ('t = tab("T")\n', 10, "tab(...) gives no value: write it on a line of its own"),
        ('t = total()\nt += 1\n', 11, "`t += 1` changes a node's value, which only a brick can do"),
        ('number("T", total(Y))\n', 10, "Y isn't defined before this line"),
    ],
)
def test_a_line_that_cant_become_a_node_is_refused_naming_it(layout, line, problem):
    assert f"- line {line}: {problem}\n" in refusal(HEAD + layout)


def test_every_line_that_cant_become_a_node_is_named_in_order():
    message = refusal(HEAD + 'while True:\n    pass\nprint(1)\nif x:\n    pass\n')
    assert message.splitlines()[1:4] == [
        "- line 10: a while loop can't become a node: put it inside a @brick function",
        "- line 12: `print(...)` is neither a @brick function nor a widget imported from dagboard",
        "- line 13: an if statement can't become a node: put it inside a @brick function",
    ]


def test_a_typed_dict_output_is_read_by_key_and_never_whole():
    head = (
        "from typing import TypedDict\n\nfrom dagboard import brick, number\n\n\n"
        "class Pair(TypedDict):\n    a: float\n    b: float\n\n\n"
        "@brick\ndef pair() -> Pair:\n    \"\"\"Two numbers.\"\"\"\n    return {\"a\": 1.0, \"b\": 2.0}\n\n\n"
    )
    result = split(head + 'p = pair()\nnumber("A", p.a)\nnumber("B", p["b"])\n')
    assert [n["args"][1] for n in result["nodes"][1:]] == [{"node": 1, "output": "a"}, {"node": 1, "output": "b"}]
    assert "- line 18: pair has no output c: its outputs are a, b\n" in refusal(head + 'p = pair()\nnumber("C", p.c)\n')
    assert "- line 18: `p` has the outputs a, b: pass one, such as `p.a`\n" in refusal(head + 'p = pair()\nnumber("P", p)\n')


@pytest.mark.parametrize(
    ("text", "line", "problem"),
    [
        ("from dagboard import number\n\nX = 1\n", 1, "the module has no function marked @brick, imported from dagboard as `from dagboard import brick`"),
        ("from dagboard import brick\n\n\n@brick\nasync def f() -> float:\n    return 1.0\n", 5, "the brick f is async: a brick is a plain def"),
        ("from dagboard import brick\n\n\n@brick()\ndef f() -> float:\n    return 1.0\n", 5, "write @brick alone above f, with no arguments"),
        ("from dagboard import brick\n\n\n@brick\ndef f(*xs: float) -> float:\n    return 1.0\n", 5, "the brick f takes *args or **kwargs: name each parameter"),
        (HEAD + "t = total()\n\n\n@brick\ndef g() -> float:\n    \"\"\"Reads a node.\"\"\"\n    return t\n", 14, "the brick g reads t, a node's value: take it as a parameter"),
    ],
)
def test_a_module_that_breaks_a_rule_is_refused_naming_the_line(text, line, problem):
    assert f"- line {line}: {problem}\n" in refusal(text)


def test_a_module_that_isnt_python_is_refused():
    with pytest.raises(AnalysisError):
        split("def (:\n")


def test_the_sales_plan_joins_into_its_module():
    module = join_module((ONEFILE / "sales.join.json").read_bytes())
    assert module == (ONEFILE / "sales.joined.py").read_text(encoding="utf-8")


def test_the_joined_module_splits_into_the_same_bricks_and_dagboard():
    original = split_module("sales.py", (ONEFILE / "sales.py").read_bytes())
    joined = split_module("sales.joined.py", (ONEFILE / "sales.joined.py").read_bytes())
    assert {b["name"]: b["code"] for b in joined["bricks"]} == {b["name"]: b["code"] for b in original["bricks"]}
    strip = lambda result: [{k: v for k, v in n.items() if k not in ("line", "var")} for n in result["nodes"]]  # noqa: E731
    expected = strip(original)
    # The plan gives the select's default, which the original module leaves to the brick parameter it feeds
    expected[1]["kwargs"]["default"] = {"literal": "all"}
    assert strip(joined) == expected
    assert [t["items"] for t in joined["tabs"]] == [t["items"] for t in original["tabs"]]


def test_join_writes_each_shared_import_and_definition_once_and_names_a_value_read_twice():
    plan = {
        "bricks": [
            {"name": "a", "code": "import math\n\nK = 2\n\n\ndef handle() -> float:\n    return math.pi * K\n"},
            {"name": "b", "code": "import math\n\nK = 2\n\n\ndef handle(x: float) -> float:\n    return math.sqrt(x) * K\n"},
        ],
        "nodes": [
            {"id": 1, "brick": "a", "args": {}},
            {"id": 2, "brick": "b", "args": {"x": {"node": 1, "output": None}}},
            {"id": 3, "widget": "number", "args": [{"literal": "B"}, {"node": 2, "output": None}], "kwargs": {}},
            {"id": 4, "widget": "number", "args": [{"literal": "B again"}, {"node": 2, "output": None}], "kwargs": {}},
        ],
        "tabs": [],
    }
    module = join_module(json.dumps(plan).encode())
    assert module == (
        "import math\n\nfrom dagboard import brick, number\n\nK = 2\n\n\n"
        "@brick\ndef a() -> float:\n    return math.pi * K\n\n\n"
        "@brick\ndef b(x: float) -> float:\n    return math.sqrt(x) * K\n\n\n"
        "b_2 = b(a)\nnumber(\"B\", b_2)\nnumber(\"B again\", b_2)\n"
    )
    assert split_module("joined.py", module.encode())["bricks"][1]["code"] == "import math\n\nK = 2\n\n\ndef handle(x: float) -> float:\n    return math.sqrt(x) * K\n"


def test_join_names_a_value_apart_from_a_keyword_and_what_the_module_binds():
    plan = {
        "bricks": [{"name": "a", "code": "def handle() -> float:\n    return 1.0\n"}],
        "nodes": [
            {"id": 1, "widget": "number_input", "args": [{"literal": "Class"}], "kwargs": {}, "var": "class"},
            {"id": 2, "widget": "number_input", "args": [{"literal": "A"}], "kwargs": {}, "var": "a"},
        ],
        "tabs": [],
    }
    assert join_module(json.dumps(plan).encode()).endswith('class_2 = number_input("Class")\na_2 = number_input("A")\n')


@pytest.mark.parametrize(
    ("bricks", "problem"),
    [
        ([{"name": "a", "code": "K = 1\n\ndef handle():\n    return K\n"}, {"name": "b", "code": "K = 2\n\ndef handle():\n    return K\n"}], "the brick b defines K differently from another brick"),
        ([{"name": "a", "code": "def other():\n    return 1\n"}], "the brick a's code has no function handle"),
        ([{"name": "a", "code": "def handle(:\n"}], "the brick a's code isn't valid Python"),
    ],
)
def test_join_refuses_bricks_one_module_cant_hold(bricks, problem):
    with pytest.raises(AnalysisError, match=problem):
        join_module(json.dumps({"bricks": bricks, "nodes": [], "tabs": []}).encode())


def test_join_refuses_what_isnt_a_plan():
    with pytest.raises(AnalysisError, match="the plan to write a module from isn't one"):
        join_module(b'{"bricks": 1}')
