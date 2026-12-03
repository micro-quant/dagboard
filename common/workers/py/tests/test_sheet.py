"""bridge_core.analysis reads Excel workbooks without evaluating them: formula.py's
tokens, xlsx.py's package and sheet.py's split into tables, inputs, formula groups and charts. It
reads a CSV file as a workbook with one table (csvbook.py).

- The workbooks are built in tests/workbooks.py, with the values Excel saves beside formulas. The
  sample analysis/workbooks/sales.xlsx is one of them, with its expected analysis beside it, which
  the Pyodide host's tests compare with too. After changing the analysis, write it again from
  common/workers/py: python -m bridge_core.analysis tests/analysis/workbooks/sales.xlsx >
  tests/analysis/workbooks/sales.analysis.json
- The sample analysis/workbooks/regional_sales.csv has its expected analysis beside it too, written
  the same way, which the monoserver's tests answer for it.
- Every analysis is checked against common/contracts/ai/sheet-analysis.json with jsonschema, which
  Pyodide doesn't have, so the check is skipped there.
- openpyxl, a dev dependency that Pyodide doesn't have either, checks the reader against a second
  reader and a second writer.
"""
import codecs
import datetime
import io
import json
import pathlib
import sys
import zipfile

import pytest

from bridge_core.analysis import (
    AnalysisError,
    analyze_sheet,
    csvbook,
    formula,
    read_sheet,
    sheet,
    sheet_tables,
    to_json,
    xlsx,
)
from bridge_core.analysis.__main__ import main
from workbooks import (
    DATE,
    DATETIME,
    ISO_DATE,
    PERCENT,
    REL,
    TIME,
    F,
    Sheet,
    Styled,
    rels_xml,
    sales,
    workbook,
)

HERE = pathlib.Path(__file__).resolve().parent
SAMPLE = HERE / "analysis" / "workbooks" / "sales.xlsx"
CSV_SAMPLE = HERE / "analysis" / "workbooks" / "regional_sales.csv"
SCHEMA = HERE.parent.parent.parent / "contracts" / "ai" / "sheet-analysis.json"
PYODIDE = sys.platform == "emscripten"

if PYODIDE:
    VALIDATOR = None
else:
    import jsonschema

    VALIDATOR = jsonschema.Draft202012Validator(json.loads(SCHEMA.read_text()))


def analyse(data, filename="book.xlsx"):
    result = analyze_sheet(filename, data)
    if VALIDATOR:
        VALIDATOR.validate(result)
    # The same bytes give the same result, which JSON keeps
    assert json.loads(json.dumps(result)) == result
    return result


def by_id(entries, id):
    return next(e for e in entries if e["id"] == id)


def codes(result):
    return [(i["code"], i["ref"]) for i in result["issues"]]


# Formulas


def test_a_formula_reads_as_tokens():
    found = formula.tokens("=SUM('My Sheet'!$A$1:B2, Orders[[#This Row],[Qty]], _xlfn.XLOOKUP(A:A, 1:3, Rate), \"a\"\"b\", #N/A, {1,2;3,4}, TRUE, A1#, [1]Other!A1)")
    kinds = [(t.kind, t.text) for t in found if t.kind not in ("space", "op")]
    assert kinds == [
        ("function", "SUM("), ("ref", "'My Sheet'!$A$1:B2"), ("table", "Orders[[#This Row],[Qty]]"),
        ("function", "_xlfn.XLOOKUP("), ("ref", "A:A"), ("ref", "1:3"), ("name", "Rate"), ("string", '"a""b"'),
        ("error", "#N/A"), ("array", "{1,2;3,4}"), ("bool", "TRUE"), ("ref", "A1#"), ("ref", "[1]Other!A1"),
    ]
    refs = [t.value for t in found if t.kind == "ref"]
    assert [(r.sheet, r.external, r.kind, r.area()) for r in refs] == [
        ("My Sheet", None, "area", (1, 1, 2, 2)),
        (None, None, "columns", (1, 1, formula.MAX_ROW, 1)),
        (None, None, "rows", (1, 1, 3, formula.MAX_COL)),
        (None, None, "cell", (1, 1, 1, 1)),
        ("Other", "[1]", "cell", (1, 1, 1, 1)),
    ]
    assert refs[3].spill
    assert next(t for t in found if t.kind == "string").value == 'a"b'
    assert next(t for t in found if t.kind == "table").value == ("Orders", "[#This Row],[Qty]")
    # The text comes back as it was
    text = "=IF(A1>=2,\"x\",-B$2%)&'O''Neil'!C3"
    assert "".join(t.text for t in formula.tokens(text)) == text


def test_a_formula_moves_as_excel_moves_a_shared_formula():
    assert formula.moved("A1+$B$2+B$3+$C4+Sheet2!A:A+1:1", 2, 1) == "B3+$B$2+C$3+$C6+Sheet2!B:B+3:3"
    assert formula.moved("'My Sheet'!A1*Rate", 1, 0) == "'My Sheet'!A2*Rate"
    # A reference that leaves the sheet is an error, as Excel writes it
    assert formula.moved("A1+B2", -1, 0) == "#REF!+B1"
    assert formula.moved('"A1"&A1', 0, 1) == '"A1"&B1'


def test_formulas_compare_in_relative_form():
    template = formula.template
    assert template(formula.tokens("A1*$B$1"), 1, 3) == template(formula.tokens("A2*$B$1"), 2, 3)
    assert template(formula.tokens("A1*$B$1"), 1, 3) != template(formula.tokens("A1*$B$1"), 2, 3)
    assert template(formula.tokens("SUM(A1:A3)"), 4, 1) == template(formula.tokens("SUM(B1:B3)"), 4, 2)


def test_functions_are_named_without_excels_prefix():
    assert formula.functions(formula.tokens("_xlfn.XLOOKUP(1,A:A,B:B)+SUM(1)+sum(2)")) == ["XLOOKUP", "SUM"]


@pytest.mark.parametrize("col, name", [(1, "A"), (26, "Z"), (27, "AA"), (702, "ZZ"), (703, "AAA"), (16384, "XFD")])
def test_columns_are_named_as_excel_names_them(col, name):
    assert formula.column_name(col) == name
    assert formula.column_number(name) == col


def test_areas_and_sheets_are_written_as_excel_writes_them():
    assert formula.area_name(1, 1, 1, 1) == "A1"
    assert formula.area_name(1, 1, 2, 2) == "A1:B2"
    assert formula.parse_area("B2:A1") == (1, 1, 2, 2)
    assert formula.sheet_prefix("Data") == "Data!"
    assert formula.sheet_prefix("My Sheet") == "'My Sheet'!"
    assert formula.sheet_prefix("O'Neil") == "'O''Neil'!"


# The split


def test_the_sample_gives_its_expected_result():
    result = analyse(SAMPLE.read_bytes(), SAMPLE.name)
    assert to_json(result) == SAMPLE.with_suffix(".analysis.json").read_text(encoding="utf-8")
    assert result == analyse(sales(), SAMPLE.name) | {"source": result["source"]}


@pytest.mark.skipif(PYODIDE, reason="Pyodide has no jsonschema")
def test_the_schema_is_a_valid_json_schema():
    jsonschema.Draft202012Validator.check_schema(json.loads(SCHEMA.read_text()))



def test_a_workbook_splits_into_tables_inputs_groups_and_charts():
    result = analyse(sales(), "sales.xlsx")
    assert result["schemaVersion"] == sheet.SCHEMA_VERSION
    assert result["source"]["name"] == "sales.xlsx"
    assert result["source"]["format"] == "xlsx"
    assert [s["name"] for s in result["sheets"]] == ["Orders", "Inputs", "Summary"]
    assert result["sheets"][0]["parts"] == ["Orders!A1:F21", "Orders!E2:E21", "Orders!F2:F21"]
    # The heading nothing reads stays a label
    assert result["sheets"][1]["labels"] == [{"cell": "A1", "text": "Assumptions"}]

    [orders] = result["tables"]
    assert orders["id"] == "Orders!A1:F21"
    assert (orders["origin"], orders["header"], orders["rows"]) == ("header", "A1:F1", 20)
    assert [(c["name"], c["column"], c["type"]) for c in orders["columns"]] == [
        ("Date", "A", "date"), ("Region", "B", "text"), ("Units", "C", "integer"), ("Price", "D", "number"),
    ]
    assert orders["dataFile"] == "sales/Orders.csv"
    assert len(orders["sample"]) == sheet.SAMPLE_ROWS
    assert orders["sample"][0] == ["2024-01-03", "South", 2, 2.5]
    assert orders["readBy"] == ["Orders!E2:E21", "Summary!B2"]
    assert orders["charts"] == ["Orders/chart1"]

    rate = by_id(result["inputs"], "Inputs!B3")
    assert (rate["label"], rate["type"], rate["format"], rate["value"]) == ("Tax rate", "number", "percent", 0.25)
    assert rate["names"] == ["Rate"]
    assert rate["readBy"] == ["Orders!F2:F21"]
    region = by_id(result["inputs"], "Inputs!B4")
    assert (region["type"], region["options"], region["readBy"]) == ("choice", ["North", "South"], ["Summary!B2"])

    revenue = by_id(result["groups"], "Orders!E2:E21")
    assert (revenue["direction"], revenue["cells"], revenue["formula"], revenue["label"]) == ("down", 20, "=C2*D2", "Revenue")
    assert revenue["table"] == "Orders!A1:F21"
    assert revenue["reads"] == [{"id": "Orders!A1:F21", "kind": "table", "columns": ["Price", "Units"]}]
    assert revenue["readBy"] == ["Orders!F2:F21", "Summary!B1", "Summary!B2"]
    # What a chart draws is an output, though formulas read it too
    assert revenue["output"]
    assert revenue["values"] == {"count": 20, "sample": [i * 2.5 for i in range(2, 12)], "sum": 575, "min": 5, "max": 52.5}
    with_tax = by_id(result["groups"], "Orders!F2:F21")
    assert with_tax["names"] == ["Rate"]
    assert [r["id"] for r in with_tax["reads"]] == ["Orders!E2:E21", "Inputs!B3"]
    assert with_tax["output"]

    total = by_id(result["groups"], "Summary!B1")
    assert (total["direction"], total["label"], total["functions"], total["value"]) == ("single", "Total revenue", ["SUM"], 575)
    assert total["values"] is None
    north = by_id(result["groups"], "Summary!B2")
    assert north["reads"] == [
        {"id": "Orders!A1:F21", "kind": "table", "columns": ["Region"]},
        {"id": "Orders!E2:E21", "kind": "group", "columns": None},
        {"id": "Inputs!B4", "kind": "input", "columns": None},
    ]

    [chart] = result["charts"]
    assert (chart["id"], chart["anchor"], chart["type"], chart["title"]) == ("Orders/chart1", "H2", "line", "Revenue")
    assert chart["series"] == [{
        "name": "Revenue", "categories": "Orders!$A$2:$A$21", "values": "Orders!$E$2:$E$21",
        "reads": ["Orders!A1:F21", "Orders!E2:E21"],
    }]
    assert result["names"] == [{"name": "Rate", "sheet": None, "refersTo": "Inputs!$B$3", "kind": "range", "target": "Inputs!B3"}]
    assert result["issues"] == []


def test_an_excel_table_keeps_its_name_and_its_calculated_columns_are_groups():
    cells = {"A1": "Item", "B1": "Qty", "C1": "Price", "D1": "Total"}
    for r in range(2, 6):
        cells[f"A{r}"] = f"item {r}"
        cells[f"B{r}"] = r
        cells[f"C{r}"] = 1.5
        cells[f"D{r}"] = F("Sales[[#This Row],[Qty]]*Sales[[#This Row],[Price]]", r * 1.5)
    cells["A8"] = "Total"
    cells["D8"] = F("SUBTOTAL(109,Sales[Total])", 21.0)
    cells["F1"] = "Units"
    cells["G1"] = F("SUM(Sales[Qty])", 14)
    columns = [("Item", None), ("Qty", None), ("Price", None), ("Total", "Sales[[#This Row],[Qty]]*Sales[[#This Row],[Price]]")]
    result = analyse(workbook([Sheet("Data", cells, tables=[("Sales", "A1:D8", columns, 1, 1)])]))
    [table] = result["tables"]
    assert (table["name"], table["origin"], table["range"], table["dataFile"]) == ("Sales", "table", "A1:D8", "book/Sales.csv")
    # Without the empty rows before its totals row, and without the calculated column
    assert table["rows"] == 4
    assert [c["name"] for c in table["columns"]] == ["Item", "Qty", "Price"]
    assert table["readBy"] == ["Data!D2:D5", "Data!G1"]
    total = by_id(result["groups"], "Data!D2:D5")
    assert (total["label"], total["table"]) == ("Total", "Data!A1:D8")
    assert total["reads"] == [{"id": "Data!A1:D8", "kind": "table", "columns": ["Price", "Qty"]}]
    units = by_id(result["groups"], "Data!G1")
    assert units["reads"] == [{"id": "Data!A1:D8", "kind": "table", "columns": ["Qty"]}]
    assert sheet_tables("book.xlsx", workbook([Sheet("Data", cells, tables=[("Sales", "A1:D8", columns, 1, 1)])])) == [
        {"path": "book/Sales.csv", "text": "Item,Qty,Price\nitem 2,2,1.5\nitem 3,3,1.5\nitem 4,4,1.5\nitem 5,5,1.5\n"},
    ]


def test_excels_escapes_in_text_are_decoded_and_a_line_break_in_a_column_name_is_a_space():
    # Excel writes a table's column name Total⏎Sales as Total_x000a_Sales, and a carriage return
    # in a cell's text as _x000D_; _x005F_ keeps a literal _x0041_ as written
    cells = {"A1": "Region", "B1": "Total\nSales", "A2": "North", "B2": 10, "A3": "South", "B3": 20,
             "D1": "Line_x000D_\nbreak", "D2": "_x005F_x0041_", "D3": "_x0041_",
             "F1": "Units", "G1": F("SUM(Sales[Total_x000a_Sales])", 30),
             "I1": "Month", "J1": "Units\nsold", "I2": "Jan", "J2": 1, "I3": "Feb", "J3": 2, "I4": "Mar", "J4": 3}
    data = workbook([Sheet("Data", cells, tables=[("Sales", "A1:B3", [("Region", None), ("Total_x000a_Sales", None)])])])
    result = analyse(data)
    [table, header] = result["tables"]
    assert [c["name"] for c in table["columns"]] == ["Region", "Total Sales"]
    assert by_id(result["groups"], "Data!G1")["reads"] == [{"id": "Data!A1:B3", "kind": "table", "columns": ["Total Sales"]}]
    # A header row's line break is a space too
    assert [c["name"] for c in header["columns"]] == ["Month", "Units sold"]
    assert sheet_tables("book.xlsx", data)[0] == {"path": "book/Sales.csv", "text": "Region,Total Sales\nNorth,10\nSouth,20\n"}
    found = {c["cell"]: c["value"] for c in read_sheet("book.xlsx", data, ["Data!D1:D3"])["cells"]}
    assert found == {"Data!D1": "Line\r\nbreak", "Data!D2": "_x0041_", "Data!D3": "A"}
    assert xlsx.unescape("_xD83D__xDE00_ and _x005f_x_") == "\U0001F600 and _x_"


def test_formulas_group_down_across_over_a_block_and_as_arrays():
    cells = {"A1": "x", "B1": "y", "C1": "x10", "D1": "y10"}
    for r in (2, 3, 4):
        cells[f"A{r}"] = r
        cells[f"B{r}"] = r * 2
        cells[f"C{r}"] = F(f"A{r}*10", r * 10)
        cells[f"D{r}"] = F(f"B{r}*10", r * 20)
    cells.update({
        "A7": "Year", "B7": 2021, "C7": 2022, "D7": 2023,
        "A8": "Next", "B8": F("B7+1", 2022, shared=(1, "B8:D8")), "C8": F(None, 2023, shared=1), "D8": F(None, 2024, shared=1),
        "A10": "Doubled", "B10": F("A2:A4*2", 4, array="B10:B12"), "B11": 6, "B12": 8,
    })
    result = analyse(workbook([Sheet("S", cells)]))
    groups = {g["id"]: g for g in result["groups"]}
    assert (groups["S!C2:D4"]["direction"], groups["S!C2:D4"]["formula"], groups["S!C2:D4"]["cells"]) == ("block", "=A2*10", 6)
    assert groups["S!C2:D4"]["reads"] == [{"id": "S!A1:D4", "kind": "table", "columns": ["x", "y"]}]
    assert (groups["S!B8:D8"]["direction"], groups["S!B8:D8"]["formula"], groups["S!B8:D8"]["label"]) == ("across", "=B7+1", "Next")
    assert groups["S!B8:D8"]["values"]["sample"] == [2022, 2023, 2024]
    # An array formula's references don't move over its cells
    doubled = groups["S!B10:B12"]
    assert (doubled["direction"], doubled["cells"], doubled["label"]) == ("array", 3, "Doubled")
    assert doubled["reads"] == [{"id": "S!A1:D4", "kind": "table", "columns": ["x"]}]
    assert doubled["values"]["sample"] == [4, 6, 8]


def test_a_shared_formula_reads_as_each_cell_holds_it():
    cells = read_sheet("sales.xlsx", sales(), ["Orders!E5:F5"])["cells"]
    assert [(c["cell"], c["formula"], c["value"]) for c in cells] == [
        ("Orders!E5", "=C5*D5", 12.5), ("Orders!F5", "=E5*(1+Rate)", 15.625),
    ]


def test_values_keep_their_types():
    cells = {
        "A1": "When", "B1": datetime.date(2024, 2, 29),
        "A2": "Stamp", "B2": datetime.datetime(2024, 3, 1, 13, 30),
        "A3": "Time", "B3": Styled(0.75, TIME),
        "A4": "Iso", "B4": Styled(45351, ISO_DATE),
        "A5": "Flag", "B5": True,
        "A6": "Share", "B6": Styled(0.5, PERCENT),
        "A7": "Big", "B7": 12345678901,
        "D1": F("B1+1", datetime.date(2024, 3, 1), style=DATE),
        "D2": F("B2", datetime.datetime(2024, 3, 1, 13, 30), style=DATETIME),
        "D3": F("B3*2", 1.5),
        "D4": F("B4", 45351, style=ISO_DATE),
        "D5": F("AND(B5,B6>0)", True),
        "D6": F("B6/0", "#DIV/0!"),
        "D7": F("B7&\"\"", "12345678901"),
    }
    result = analyse(workbook([Sheet("V", cells)]))
    inputs = {i["cell"]: (i["type"], i["format"], i["value"]) for i in result["inputs"]}
    assert inputs == {
        "B1": ("date", None, "2024-02-29"), "B2": ("datetime", None, "2024-03-01T13:30:00"),
        "B3": ("time", None, "18:00:00"), "B4": ("date", None, "2024-02-29"), "B5": ("boolean", None, True),
        "B6": ("number", "percent", 0.5), "B7": ("number", None, 12345678901),
    }
    groups = {g["range"]: (g["type"], g["value"]) for g in result["groups"]}
    assert groups == {
        "D1": ("date", "2024-03-01"), "D2": ("datetime", "2024-03-01T13:30:00"), "D3": ("number", 1.5),
        "D4": ("date", "2024-02-29"), "D5": ("boolean", True), "D6": ("error", "#DIV/0!"), "D7": ("text", "12345678901"),
    }
    assert codes(result) == [("errors", None)]


def test_dates_follow_the_workbooks_date_system():
    # Serial 0 is 1904-01-01 in the 1904 system; in the 1900 one, serial 60 is Excel's 1900-02-29,
    # which never was, so the days before it are a day later than a plain count gives
    cells = {"A1": "a", "B1": Styled(0, DATE), "A2": "b", "B2": Styled(1, DATE), "C1": F("B1+B2", 1, style=DATE)}
    result = analyse(workbook([Sheet("D", cells)], date1904=True))
    assert result["source"]["date1904"]
    assert [i["value"] for i in result["inputs"]] == ["1904-01-01", "1904-01-02"]
    cells = {"A1": "a", "B1": Styled(1, DATE), "A2": "b", "B2": Styled(59, DATE), "A3": "c", "B3": Styled(61, DATE),
             "C1": F("B1+B2+B3", 121, style=DATE)}
    result = analyse(workbook([Sheet("D", cells)]))
    assert [i["value"] for i in result["inputs"]] == ["1900-01-01", "1900-02-28", "1900-03-01"]



def test_times_a_hair_below_a_second_carry_into_it():
    # =A2+1/24 filled down gives sums a hair below the hour, such as 45292.12499999999 for 03:00,
    # which round up to the second, the minute, the hour and the day. The serials are kept
    # as values, as a sheet of readings pasted as values keeps them.
    cells, moment = {"A1": "time", "B1": "MW"}, 45292
    for r in range(2, 8):
        cells[f"A{r}"], cells[f"B{r}"] = Styled(moment, DATETIME), 98 + r
        moment += 1 / 24
    [found] = sheet_tables("load.xlsx", workbook([Sheet("Load", cells)]))
    assert found["text"].splitlines()[1:] == [f"2024-01-01T{h:02}:00:00,{100 + h}" for h in range(6)]
    assert xlsx.serial_date(45292.12499999999, False) == datetime.datetime(2024, 1, 1, 3)
    assert xlsx.serial_date(45292.99999999999, False) == datetime.datetime(2024, 1, 2)
    assert xlsx.serial_date(45292.5 + 0.0004 / 86400, False) == datetime.datetime(2024, 1, 1, 12)
    assert xlsx.serial_date(45292.5 + 0.0006 / 86400, False) == datetime.datetime(2024, 1, 1, 12, 0, 0, 1000)


def test_elapsed_hours_keep_their_whole_days():
    # Excel gives a duration over a day, such as 30:00:00, the built-in format 46, [h]:mm:ss: its
    # cells read as numbers of days, as a custom [h]:mm one does, never as a time of day
    openpyxl = pytest.importorskip("openpyxl")
    book = openpyxl.Workbook()
    hours = book.active
    hours.title = "Hours"
    hours.append(["Task", "Hours", "Planned"])
    for task, spent, planned in [("Build", 1.25, 1.5), ("Test", 0.5, 0.25), ("Ship", 2, 3.75)]:
        hours.append([task, spent, planned])
    for row in range(2, 5):
        hours[f"B{row}"].number_format = "[h]:mm:ss"
        hours[f"C{row}"].number_format = "[h]:mm"
    out = io.BytesIO()
    book.save(out)
    data = out.getvalue()
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        styles = package.read("xl/styles.xml").decode()
    # openpyxl saves [h]:mm:ss as Excel does, by its built-in id, and [h]:mm as a custom code
    assert 'numFmtId="46"' in styles and 'formatCode="[h]:mm"' in styles
    [found] = sheet_tables("hours.xlsx", data)
    assert found["text"] == "Task,Hours,Planned\nBuild,1.25,1.5\nTest,0.5,0.25\nShip,2,3.75\n"
    cells = {c["cell"]: (c["type"], c["value"]) for c in read_sheet("hours.xlsx", data, ["Hours!B2:C4"])["cells"]}
    assert cells == {
        "Hours!B2": ("number", 1.25), "Hours!C2": ("number", 1.5), "Hours!B3": ("number", 0.5),
        "Hours!C3": ("number", 0.25), "Hours!B4": ("number", 2), "Hours!C4": ("number", 3.75),
    }
    assert xlsx.format_meaning(46, None) is None and xlsx.format_meaning(21, None) == "time"


def test_elapsed_codes_with_doubled_letters_keep_their_whole_days():
    # [hh]:mm, [mm]:ss and [ss] count past a day too, as [h] does, so 1.25 days isn't 06:00:00
    for code in ("[hh]:mm:ss", "[hh]:mm", "[HH]:MM", "[mm]:ss", "[mm]:ss.0", "[ss]", "[m]", "[Red][hh]:mm"):
        assert xlsx.format_meaning(200, code) is None, code
    assert xlsx.format_meaning(200, "hh:mm") == "time" and xlsx.format_meaning(200, "mm:ss") == "time"
    openpyxl = pytest.importorskip("openpyxl")
    book = openpyxl.Workbook()
    hours = book.active
    hours.title = "Hours"
    hours.append(["Task", "Spent", "Laps"])
    hours.append(["Build", 1.25, 0.5])
    hours["B2"].number_format = "[hh]:mm:ss"
    hours["C2"].number_format = "[mm]:ss"
    out = io.BytesIO()
    book.save(out)
    cells = {c["cell"]: (c["type"], c["value"]) for c in read_sheet("hours.xlsx", out.getvalue(), ["Hours!B2:C2"])["cells"]}
    assert cells == {"Hours!B2": ("number", 1.25), "Hours!C2": ("number", 0.5)}

def test_inputs_have_labels_choices_and_names():
    lists = {"A1": "Low", "A2": "Mid", "A3": "High"}
    cells = {
        "A1": "Level", "B1": "Low", "C1": "Mid",
        "A2": "Count", "B2": 3,
        "E1": F("B1&C1&Fee&Region&B2", "LowMid0.25EU3"),
    }
    data = workbook([
        Sheet("Main", cells, validations=[("B1:C1", "Lists!$A$1:$A$3")]),
        Sheet("Lists", lists, state="hidden"),
    ], names=[
        ("Fee", "0.25", None, False), ("Region", '"EU"', 0, False), ("Negative", "-2", None, False),
        ("_xlnm.Print_Area", "Main!$A$1:$E$2", 0, True), ("Hidden", "1", None, True), ("Picks", "Lists!$A$1:$A$3", None, False),
    ])
    result = analyse(data)
    inputs = {i["id"]: i for i in result["inputs"]}
    assert list(inputs) == ["Main!B1", "Main!C1", "Main!B2", "Fee", "Main!Region", "Negative"]
    assert (inputs["Main!B1"]["label"], inputs["Main!B1"]["type"], inputs["Main!B1"]["options"]) == ("Level", "choice", ["Low", "Mid", "High"])
    # An input beside another isn't its label
    assert inputs["Main!C1"]["label"] is None
    assert (inputs["Main!B2"]["label"], inputs["Main!B2"]["type"]) == ("Count", "number")
    assert (inputs["Fee"]["sheet"], inputs["Fee"]["cell"], inputs["Fee"]["value"], inputs["Fee"]["readBy"]) == (None, None, 0.25, ["Main!E1"])
    assert inputs["Negative"]["value"] == -2
    assert (inputs["Main!Region"]["type"], inputs["Main!Region"]["value"]) == ("text", "EU")
    assert [(n["name"], n["sheet"], n["kind"], n["target"]) for n in result["names"]] == [
        ("Fee", None, "constant", "Fee"), ("Region", "Main", "constant", "Main!Region"),
        ("Negative", None, "constant", "Negative"), ("Picks", None, "range", None),
    ]
    assert [(s["name"], s["visible"]) for s in result["sheets"]] == [("Main", True), ("Lists", False)]
    assert by_id(result["groups"], "Main!E1")["names"] == ["Fee", "Region"]
    # A formula's own result isn't its label
    assert by_id(result["groups"], "Main!E1")["label"] is None


def test_a_range_of_labelled_constants_gives_inputs_and_a_long_one_a_table():
    cells = {"A1": "Rent", "B1": 1000, "A2": "Food", "B2": 400, "A3": "Travel", "B3": 150, "D1": F("SUM(B1:B3)", 1550)}
    result = analyse(workbook([Sheet("Budget", cells)]))
    assert result["tables"] == []
    assert [(i["cell"], i["label"]) for i in result["inputs"]] == [("B1", "Rent"), ("B2", "Food"), ("B3", "Travel")]
    cells = {"A1": "Values"}
    for r in range(2, 32):
        cells[f"A{r}"] = r
    cells["C1"] = F("AVERAGE(A2:A31)", 16.5)
    result = analyse(workbook([Sheet("Long", cells)]))
    [table] = result["tables"]
    assert (table["origin"], table["range"], table["header"], table["rows"]) == ("header", "A1:A31", "A1", 30)
    cells = {f"A{r}": r for r in range(1, 31)}
    cells["C1"] = F("AVERAGE(A1:A30)", 15.5)
    result = analyse(workbook([Sheet("Bare", cells)]))
    [table] = result["tables"]
    assert (table["origin"], table["range"], table["header"], table["columns"][0]["name"]) == ("range", "A1:A30", None, "A")


def test_a_list_of_settings_that_formulas_read_one_by_one_gives_inputs():
    cells = {"A1": "Assumption", "B1": "Value", "A2": "Growth", "B2": 0.05, "A3": "Tax", "B3": 0.2, "A4": "Years", "B4": 5}
    one_by_one = dict(cells, D1=F("(1+B2)^B4*(1-B3)", 1.0210252))
    result = analyse(workbook([Sheet("A", one_by_one)]))
    assert result["tables"] == []
    assert [(i["cell"], i["label"]) for i in result["inputs"]] == [("B2", "Growth"), ("B3", "Tax"), ("B4", "Years")]
    # As a range that a lookup reads, it's a table
    lookup = dict(cells, D1=F('VLOOKUP("Tax",A2:B4,2,FALSE)', 0.2))
    result = analyse(workbook([Sheet("A", lookup)]))
    [table] = result["tables"]
    assert (table["range"], [c["name"] for c in table["columns"]]) == ("A1:B4", ["Assumption", "Value"])
    assert result["inputs"] == []


def periods_model(header, corner="Item"):
    """Items down column A and periods across row 1, with a formula row filled across that reads them one by one."""
    cells = {"A2": "Revenue", "B2": 100, "C2": 120, "D2": 140, "A3": "Costs", "B3": 60, "C3": 70, "D3": 80}
    if corner:
        cells["A1"] = corner
    for col, value, profit in zip("BCD", header, (40, 50, 60)):
        cells[f"{col}1"] = value
        cells[f"{col}4"] = F(f"{col}2-{col}3", profit)
    return workbook([Sheet("Model", cells)])


@pytest.mark.parametrize("header, names", [
    ((2022, 2023, 2024), ["2022", "2023", "2024"]),
    ((datetime.date(2024, 1, 31), datetime.date(2024, 2, 29), datetime.date(2024, 3, 31)), ["2024-01-31", "2024-02-29", "2024-03-31"]),
    (("FY2022", "FY2023", "FY2024"), ["FY2022", "FY2023", "FY2024"]),
    (("North", "South", "East"), ["North", "South", "East"]),
])
def test_rows_under_a_header_of_periods_read_across_give_one_table(header, names):
    data = periods_model(header)
    result = analyse(data)
    [table] = result["tables"]
    assert (table["origin"], table["range"], table["header"], table["rows"]) == ("header", "A1:D3", "A1:D1", 2)
    assert [c["name"] for c in table["columns"]] == ["Item"] + names
    assert result["inputs"] == []
    assert [r["id"] for r in by_id(result["groups"], "Model!B4:D4")["reads"]] == ["Model!A1:D3"]
    [file] = sheet_tables("book.xlsx", data)
    assert file["text"] == ",".join(["Item"] + names) + "\nRevenue,100,120,140\nCosts,60,70,80\n"


def test_periods_with_no_heading_above_the_row_labels_keep_them():
    [table] = analyse(periods_model((2022, 2023, 2024), corner=None))["tables"]
    assert (table["range"], [c["name"] for c in table["columns"]]) == ("A1:D3", ["A", "2022", "2023", "2024"])


def test_a_row_of_numbers_that_arent_periods_isnt_a_header():
    [first, second] = analyse(periods_model((1, 5, 2)))["tables"]
    assert (first["range"], first["header"]) == ("B2:D2", None)
    assert (second["range"], second["header"]) == ("B3:D3", None)


def test_data_files_are_csv_with_unique_paths():
    cells = {
        "A1": "Name", "B1": "Paid", "C1": "Amount", "D1": "When", "E1": "Check",
        "A2": "Smith, J", "B2": True, "C2": 0.1, "D2": datetime.date(2024, 1, 2), "E2": F("C2/0", "#DIV/0!"),
        "A3": 'Say "hi"', "B3": False, "C3": 3, "D3": datetime.date(2024, 1, 3), "E3": F("C3/0", "#DIV/0!"),
        "G1": "Other", "G2": 1, "G3": 2, "G4": 3,
    }
    files = sheet_tables("my book?.xlsx", workbook([Sheet("Pay/roll", cells)]))
    assert files == [
        {"path": "my book_/Pay_roll A1_E3.csv", "text": 'Name,Paid,Amount,When\n"Smith, J",TRUE,0.1,2024-01-02\n"Say ""hi""",FALSE,3,2024-01-03\n'},
        {"path": "my book_/Pay_roll G1_G4.csv", "text": "Other\n1\n2\n3\n"},
    ]
    result = analyse(workbook([Sheet("Pay/roll", cells)]), "my book?.xlsx")
    assert [t["dataFile"] for t in result["tables"]] == [f["path"] for f in files]


def test_issues_name_what_the_conversion_cant_check():
    cells = {
        "A1": "Now", "B1": F("NOW()", 45000.5),
        "A2": "Elsewhere", "B2": F("[1]Other!A1*2", 4),
        "A3": "Unsaved", "B3": F("B1*2"),
        "A4": "Broken", "B4": F("1/0", "#DIV/0!"),
    }
    result = analyse(workbook([Sheet("I", cells)], macros=True, external=1), "book.xlsm")
    assert result["source"]["format"] == "xlsm"
    assert codes(result) == [
        ("macros", None), ("external-link", "I!B2"), ("volatile", "I!B1"), ("external-link", None),
        ("errors", None), ("no-saved-values", None),
    ]


def test_an_analysis_lists_the_first_parts_and_says_so(monkeypatch):
    monkeypatch.setattr(sheet, "MAX_GROUPS", 2)
    cells = {f"A{r}": F(f"{r}*2", r * 2) for r in range(1, 6, 2)}
    result = analyse(workbook([Sheet("T", cells)]), "truncated.xlsx")
    assert [g["id"] for g in result["groups"]] == ["T!A1", "T!A3"]
    assert codes(result) == [("truncated", None)]


def test_strict_workbooks_read_as_transitional_ones():
    strict = analyse(workbook([Sheet("S", {"A1": "Rate", "B1": 2, "C1": F("B1*2", 4)})], strict=True))
    plain = analyse(workbook([Sheet("S", {"A1": "Rate", "B1": 2, "C1": F("B1*2", 4)})]))
    for result in (strict, plain):
        del result["source"]["size"], result["source"]["sha256"]
    assert strict == plain
    assert by_id(strict["groups"], "S!C1")["value"] == 4


def test_merged_cells_are_listed():
    result = analyse(workbook([Sheet("M", {"A1": "Title", "A3": "x", "B3": 1, "C3": F("B3+1", 2)}, merged=["A1:C1"])]))
    assert result["sheets"][0]["merged"] == ["A1:C1"]
    assert result["sheets"][0]["labels"] == [{"cell": "A1", "text": "Title"}]


# Reading cells


def test_read_sheet_withholds_rows_past_the_sample():
    data = sales()
    found = read_sheet("sales.xlsx", data, ["Orders"])
    rows = sorted({int(c["cell"].split("!")[1][1:]) for c in found["cells"]})
    # The header and the first SAMPLE_ROWS rows of the table and of both groups
    assert rows == list(range(1, 2 + sheet.SAMPLE_ROWS))
    assert found["withheld"] == 6 * (20 - sheet.SAMPLE_ROWS)
    assert not found["truncated"]
    # Inputs and single formulas are never withheld
    found = read_sheet("sales.xlsx", data, ["Inputs!A1:B4", "Rate", "Summary!B1"])
    assert [c["cell"] for c in found["cells"]] == ["Inputs!A1", "Inputs!A3", "Inputs!B3", "Inputs!A4", "Inputs!B4", "Inputs!B3", "Summary!B1"]
    assert found["cells"][2] == {"cell": "Inputs!B3", "type": "number", "value": 0.25, "formula": None}
    assert found["withheld"] == 0
    # Every sheet, by default
    assert read_sheet("sales.xlsx", data) == read_sheet("sales.xlsx", data, ["Orders", "Inputs", "Summary"])


def test_read_sheet_reads_a_table_by_name_and_stops_at_its_limit(monkeypatch):
    cells = {"A1": "N"}
    for r in range(2, 6):
        cells[f"A{r}"] = r
    data = workbook([Sheet("T", cells, tables=[("Numbers", "A1:A5", [("N", None)])])])
    assert [c["value"] for c in read_sheet("t.xlsx", data, ["numbers"])["cells"]] == ["N", 2, 3, 4, 5]
    monkeypatch.setattr(sheet, "MAX_READ", 2)
    found = read_sheet("t.xlsx", data, ["Numbers"])
    assert (len(found["cells"]), found["truncated"]) == (2, True)


def test_read_sheet_refuses_a_range_the_workbook_doesnt_have():
    with pytest.raises(AnalysisError, match="has no range Nowhere!A1; its sheets are Orders, Inputs, Summary"):
        read_sheet("sales.xlsx", sales(), ["Nowhere!A1"])
    with pytest.raises(AnalysisError, match="name the sheet of A1, such as Orders!A1"):
        read_sheet("sales.xlsx", sales(), ["A1"])
    one = workbook([Sheet("Only", {"A1": 1})])
    assert read_sheet("one.xlsx", one, ["A1"])["cells"] == [{"cell": "Only!A1", "type": "number", "value": 1, "formula": None}]


def test_the_last_workbook_is_kept_for_the_next_call():
    data = sales()
    assert analyze_sheet("sales.xlsx", data) is analyze_sheet("sales.xlsx", data)
    other = workbook([Sheet("Only", {"A1": 1})])
    assert analyze_sheet("other.xlsx", other)["sheets"][0]["name"] == "Only"
    assert analyze_sheet("sales.xlsx", data)["sheets"][0]["name"] == "Orders"


def test_the_command_line_prints_a_workbooks_analysis(tmp_path, capsys):
    path = tmp_path / "sales.xlsx"
    path.write_bytes(sales())
    main([str(path)])
    assert json.loads(capsys.readouterr().out) == analyze_sheet("sales.xlsx", sales())


# Files it refuses


def zipped(parts):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as package:
        for name, data in parts.items():
            package.writestr(name, data)
    return out.getvalue()


def with_part(data, name, replace):
    """The workbook with one part's text changed."""
    source = zipfile.ZipFile(io.BytesIO(data))
    return zipped({n: replace(source.read(n)) if n == name else source.read(n) for n in source.namelist()})


@pytest.mark.parametrize(
    "filename, data, message",
    [
        ("old.xlsx", xlsx.OLE + b"\0" * 100, "old.xlsx is an Excel 97-2003 workbook (.xls) or a password-protected one"),
        ("notes.xlsx", b"not a zip", "notes.xlsx isn't an Excel workbook (.xlsx): it isn't a zip package"),
        ("calc.xlsx", zipped({"mimetype": "application/vnd.oasis.opendocument.spreadsheet", "content.xml": "<x/>"}),
         "calc.xlsx is an OpenDocument spreadsheet, which can't be read: save it as .xlsx"),
        ("binary.xlsx", zipped({"_rels/.rels": rels_xml([("rId1", f"{REL}/officeDocument", "xl/workbook.bin")]), "xl/workbook.bin": b"\0"}),
         "binary.xlsx is a binary workbook (.xlsb), which can't be read: save it as .xlsx"),
        ("empty.xlsx", zipped({"readme.txt": "hi"}), "empty.xlsx isn't an Excel workbook (.xlsx): its package has no workbook"),
        ("dtd.xlsx", with_part(workbook([Sheet("S", {"A1": 1})]), "xl/worksheets/sheet1.xml",
                               lambda d: d.replace(b"<worksheet", b'<!DOCTYPE x [<!ENTITY e "e">]><worksheet', 1)),
         "dtd.xlsx's part xl/worksheets/sheet1.xml declares a document type, which a workbook never has"),
        ("bad.xlsx", with_part(workbook([Sheet("S", {"A1": 1})]), "xl/worksheets/sheet1.xml", lambda d: d[:-5]),
         "bad.xlsx's part xl/worksheets/sheet1.xml isn't well-formed XML"),
        ("notes.txt", b"a,b\n1,2\n", "notes.txt isn't an Excel workbook (.xlsx or .xlsm) or a CSV file (.csv)"),
    ],
)
def test_a_file_that_isnt_a_readable_workbook_is_refused(filename, data, message):
    with pytest.raises(AnalysisError) as raised:
        analyze_sheet(filename, data)
    assert str(raised.value).startswith(message)


def test_an_encrypted_entry_is_refused():
    data = bytearray(workbook([Sheet("S", {"A1": 1})]))
    # Set the encrypted flag of each entry, in its local header and in the central directory
    for signature, offset in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):
        at = data.find(signature)
        while at >= 0:
            data[at + offset] |= 1
            at = data.find(signature, at + 4)
    with pytest.raises(AnalysisError, match="book.xlsx is encrypted, so it can't be read: save it without a password"):
        analyze_sheet("book.xlsx", bytes(data))


def test_a_workbook_too_large_is_refused(monkeypatch):
    data = workbook([Sheet("S", {f"A{r}": r for r in range(1, 21)})])
    monkeypatch.setattr(xlsx, "MAX_CELLS", 10)
    with pytest.raises(AnalysisError, match="has more than 10 cells"):
        analyze_sheet("cells.xlsx", data)
    monkeypatch.setattr(xlsx, "MAX_SIZE", 100)
    with pytest.raises(AnalysisError, match="size.xlsx is 0.0 MB, over the 0 MB a file can be"):
        analyze_sheet("size.xlsx", data)


# CSV files


SALES_CSV = (
    "Date,Region,Units,Price,Paid,Note\n"
    + "".join(f"2024-01-{d:02},{'North' if d % 2 else 'South'},{d},{d * 0.5},{'TRUE' if d % 3 else 'FALSE'},\n" for d in range(1, 21))
).encode()


def test_the_csv_sample_gives_its_expected_result():
    data = CSV_SAMPLE.read_bytes()
    assert to_json(analyse(data, CSV_SAMPLE.name)) == CSV_SAMPLE.with_suffix(".analysis.json").read_text(encoding="utf-8")
    # Its data file is the sample as it is
    assert sheet_tables(CSV_SAMPLE.name, data) == [{"path": "regional_sales/regional_sales.csv", "text": data.decode()}]


def test_a_csv_file_reads_as_a_workbook_with_one_table():
    result = analyse(SALES_CSV, "sales.csv")
    assert result["source"]["format"] == "csv"
    assert [s["name"] for s in result["sheets"]] == ["sales"]
    [table] = result["tables"]
    assert (table["id"], table["name"], table["origin"], table["header"], table["rows"]) == ("sales!A1:F21", "sales", "table", "A1:F1", 20)
    assert [(c["name"], c["type"]) for c in table["columns"]] == [
        ("Date", "date"), ("Region", "text"), ("Units", "integer"), ("Price", "number"), ("Paid", "boolean"), ("Note", "empty"),
    ]
    assert table["dataFile"] == "sales/sales.csv"
    assert len(table["sample"]) == sheet.SAMPLE_ROWS
    assert table["sample"][0] == ["2024-01-01", "North", 1, 0.5, True, None]
    assert (result["inputs"], result["groups"], result["charts"], result["issues"]) == ([], [], [], [])
    [data] = sheet_tables("sales.csv", SALES_CSV)
    assert data["path"] == "sales/sales.csv"
    assert data["text"].splitlines()[:2] == ["Date,Region,Units,Price,Paid,Note", "2024-01-01,North,1,0.5,TRUE,"]
    # Its rows past the sample are withheld, as a workbook table's are: the cells of its five columns with values
    assert read_sheet("sales.csv", SALES_CSV, ["sales"])["withheld"] == 5 * (20 - sheet.SAMPLE_ROWS)


@pytest.mark.parametrize(
    "data, text",
    [
        (b"\xef\xbb\xbfa;b\r\n1;2,5\r\n", "a,b\n1,2.5\n"),
        (b"a\tb\n1\t2\n", "a,b\n1,2\n"),
        (b'name,note\n"Smith, J","two\nlines"\n"Say ""hi""",\n\n', 'name,note\n"Smith, J","two\nlines"\n"Say ""hi""",\n'),
        (b"code,big,small,when\n007,1e3,-.5,2024-03-01 13:30\n", "code,big,small,when\n007,1000.0,-0.5,2024-03-01T13:30:00\n"),
        (b"a,b\n1\n2,3,4\n", "a,b,Column3\n1,,\n2,3,4\n"),
        # With semicolons, each column reads with the decimal mark its numbers show, or the file's
        (b"a;b\n1.5;2.25\n1.200;3\n", "a,b\n1.5,2.25\n1.2,3\n"),
        (b"a;b\n1,5;1.25\n1.200;1.200\n", "a,b\n1.5,1.25\n1200,1.2\n"),
        (b"a;b\n-1.234,5;007\n0,5;3\n", "a,b\n-1234.5,007\n0.5,3\n"),
        # and a value that reads either way stays text where neither says which
        (b"a;b\n1.200;3\n", "a,b\n1.200,3\n"),
        (b"a;b;c\n1,5;2.5;1.200\n", "a,b,c\n1.5,2.5,1.200\n"),
        (b"a;b\n1,5;1.200\n2.25;3\n", "a,b\n1.5,1.200\n2.25,3\n"),
        # A comma parts the values of a file without semicolons, so a quoted 1,5 is text
        (b'a,b\n"1,5",1.200\n', 'a,b\n"1,5",1.2\n'),
        # but a comma may group thousands, as Excel saves a number it shows as 1,234.50
        (b'a,b,c\n"1,234.50","12,000",1\n"-987.5","1,000,000","1,2345"\n', "a,b,c\n1234.5,12000,1\n-987.5,1000000,\"1,2345\"\n"),
        (b'a,b\n"01,234",5\n', 'a,b\n"01,234",5\n'),
        # With tabs, only in a column whose values show a decimal point
        (b"a\tb\tc\n1,234.50\t1,234\t1,234\n7\t2.5\tx\n", 'a,b,c\n1234.5,1234,"1,234"\n7,2.5,x\n'),
        # A first line sep= names the delimiter and isn't a row
        (b"sep=;\na;b\n1;2,5\n", "a,b\n1,2.5\n"),
        (b"\xef\xbb\xbfSEP=,\r\na,b\r\n1,2\r\n", "a,b\n1,2\n"),
        (b"sep=|\na|b\n1|2\n", "a,b\n1,2\n"),
    ],
)
def test_a_csv_file_is_read_as_its_delimiter_and_values_say(data, text):
    [found] = sheet_tables("t.csv", data)
    assert found == {"path": "t/t.csv", "text": text}


def test_a_semicolon_csv_reads_thousands_grouped_by_dots():
    # As Excel saves "CSV (semicolon)" in a German, French, Italian or Spanish locale
    data = b"Datum;Umsatz;Menge\n2024-01-02;1.234,56;1.200\n2024-01-03;987,10;950\n2024-01-04;2.000,00;1.050\n"
    [found] = sheet_tables("umsatz.csv", data)
    assert found["text"] == "Datum,Umsatz,Menge\n2024-01-02,1234.56,1200\n2024-01-03,987.1,950\n2024-01-04,2000.0,1050\n"
    [table] = analyse(data, "umsatz.csv")["tables"]
    assert [(c["name"], c["type"]) for c in table["columns"]] == [("Datum", "date"), ("Umsatz", "number"), ("Menge", "integer")]


@pytest.mark.parametrize(
    "data",
    [
        "Région\tPrix\r\nNord\t1.5\r\n".encode("utf-16"),
        codecs.BOM_UTF16_LE + "Région\tPrix\r\nNord\t1.5\r\n".encode("utf-16-le"),
        codecs.BOM_UTF16_BE + "Région\tPrix\r\nNord\t1.5\r\n".encode("utf-16-be"),
    ],
)
def test_a_utf16_csv_file_with_a_byte_order_mark_reads_as_any_csv_file(data):
    # As Excel saves Unicode Text: tab-separated UTF-16 that starts with its byte order mark, here
    # little- or big-endian
    [found] = sheet_tables("t.csv", data)
    assert found == {"path": "t/t.csv", "text": "Région,Prix\nNord,1.5\n"}
    [table] = analyse(data, "t.csv")["tables"]
    assert [(c["name"], c["type"]) for c in table["columns"]] == [("Région", "text"), ("Prix", "number")]


NOT_TEXT = "t.csv isn't UTF-8 text, or UTF-16 text with a byte order mark, which are what a CSV file can be read in: save it as CSV UTF-8"


@pytest.mark.parametrize(
    "data, message",
    [
        ("Région,Prix\n1,2\n".encode("latin-1"), NOT_TEXT),
        ("Région;Prix\n1;2\n".encode("cp1252"), NOT_TEXT),
        # UTF-32's little-endian mark starts with UTF-16's, but the file isn't UTF-16
        ("a,b\n1,2\n".encode("utf-32"), NOT_TEXT),
        # A UTF-16 mark, then a high surrogate that no low one follows
        (codecs.BOM_UTF16_LE + b"a\x00\x00\xd8", NOT_TEXT),
        # A UTF-16 file is checked as a UTF-8 one is, once it's text
        (codecs.BOM_UTF16_LE + "a\tb\n\0\1\n".encode("utf-16-le"), "t.csv isn't a CSV file: it holds binary data"),
        (codecs.BOM_UTF16_BE + "\t\n1\t2\n".encode("utf-16-be"), "t.csv has no header row naming its columns"),
        (b"", "t.csv has no header row naming its columns"),
        (b",\n1,2\n", "t.csv has no header row naming its columns"),
        (b'a,b\n"1,2\n', "t.csv isn't a valid CSV file"),
        (b"a,b\n\0\1\n", "t.csv isn't a CSV file: it holds binary data"),
    ],
)
def test_a_csv_file_that_cant_be_read_is_refused(data, message):
    with pytest.raises(AnalysisError) as raised:
        analyze_sheet("t.csv", data)
    assert str(raised.value).startswith(message)


def test_a_csv_file_too_large_is_refused(monkeypatch):
    monkeypatch.setattr(xlsx, "MAX_CELLS", 10)
    with pytest.raises(AnalysisError, match="cells.csv has more than 10 cells"):
        analyze_sheet("cells.csv", SALES_CSV)
    monkeypatch.setattr(xlsx, "MAX_SIZE", 100)
    with pytest.raises(AnalysisError, match="size.csv is 0.0 MB, over the 0 MB a file can be"):
        analyze_sheet("size.csv", SALES_CSV)


def test_a_csv_file_in_a_project_is_its_data_not_a_workbook():
    project = zipped({"sales/data/orders.csv": SALES_CSV})
    with pytest.raises(AnalysisError, match=r"^sales.zip/sales/data/orders.csv isn't an Excel workbook \(.xlsx or .xlsm\), which"):
        analyze_sheet("sales.zip", project, "sales/data/orders.csv")
    assert not sheet.is_workbook("orders.csv")
    assert sheet.is_sheet("orders.CSV") and csvbook.is_csv("orders.CSV")


# Against openpyxl


def test_a_workbook_that_openpyxl_wrote_reads_the_same(tmp_path):
    openpyxl = pytest.importorskip("openpyxl")
    from openpyxl.chart import BarChart, Reference
    from openpyxl.workbook.defined_name import DefinedName
    from openpyxl.worksheet.datavalidation import DataValidation
    from openpyxl.worksheet.table import Table

    book = openpyxl.Workbook()
    orders = book.active
    orders.title = "Orders"
    orders.append(["Date", "Region", "Units", "Price", "Revenue"])
    for i in range(12):
        orders.append([datetime.date(2024, 1, 1 + i), "North" if i % 2 else "South", i + 1, 2.5, f"=C{i + 2}*D{i + 2}"])
    orders.add_table(Table(displayName="Orders", ref="A1:E13"))
    chart = BarChart()
    chart.title = "Revenue"
    chart.add_data(Reference(orders, min_col=5, min_row=1, max_row=13), titles_from_data=True)
    chart.set_categories(Reference(orders, min_col=1, min_row=2, max_row=13))
    orders.add_chart(chart, "G2")
    inputs = book.create_sheet("Inputs")
    inputs["A1"], inputs["B1"] = "Tax", 0.2
    inputs["B1"].number_format = "0%"
    inputs["A2"], inputs["B2"] = "Region", "North"
    choice = DataValidation(type="list", formula1='"North,South"')
    inputs.add_data_validation(choice)
    choice.add("B2")
    inputs["A4"], inputs["B4"] = "Total", '=SUMIF(Orders!B2:B13,B2,Orders!E2:E13)*(1+Tax)'
    inputs.merge_cells("A6:C6")
    inputs["A6"] = "Notes"
    book.defined_names["Tax"] = DefinedName("Tax", attr_text="Inputs!$B$1")
    out = io.BytesIO()
    book.save(out)
    result = analyse(out.getvalue(), "openpyxl.xlsx")

    [table] = result["tables"]
    assert (table["name"], table["origin"], table["rows"], table["charts"]) == ("Orders", "table", 12, ["Orders/chart1"])
    assert [(c["name"], c["type"]) for c in table["columns"]] == [("Date", "date"), ("Region", "text"), ("Units", "integer"), ("Price", "number")]
    assert table["sample"][0] == ["2024-01-01", "South", 1, 2.5]
    assert [(i["id"], i["type"], i["format"], i["names"]) for i in result["inputs"]] == [
        ("Inputs!B1", "number", "percent", ["Tax"]), ("Inputs!B2", "choice", None, []),
    ]
    revenue = by_id(result["groups"], "Orders!E2:E13")
    assert (revenue["formula"], revenue["label"], revenue["output"]) == ("=C2*D2", "Revenue", True)
    assert by_id(result["groups"], "Inputs!B4")["reads"] == [
        {"id": "Orders!A1:E13", "kind": "table", "columns": ["Region"]},
        {"id": "Orders!E2:E13", "kind": "group", "columns": None},
        {"id": "Inputs!B1", "kind": "input", "columns": None},
        {"id": "Inputs!B2", "kind": "input", "columns": None},
    ]
    [chart] = result["charts"]
    assert (chart["type"], chart["title"], chart["anchor"], chart["series"][0]["name"]) == ("column", "Revenue", "G2", "Revenue")
    assert result["sheets"][1]["merged"] == ["A6:C6"]
    # openpyxl saves no values beside formulas
    assert codes(result) == [("no-saved-values", None)]


@pytest.mark.parametrize("date1904", [False, True])
def test_cells_read_as_openpyxl_reads_them(date1904):
    openpyxl = pytest.importorskip("openpyxl")
    cells = {
        "A1": "text", "B1": 1, "C1": 2.5, "D1": True, "E1": datetime.date(2024, 2, 29),
        "F1": datetime.datetime(2024, 3, 1, 13, 30, 15), "G1": Styled(0.75, TIME), "H1": Styled(0.5, PERCENT),
        "A2": F("B1*2", 2), "B2": F('"a"&"b"', "ab"), "C2": F("1/0", "#DIV/0!"), "D2": F("NOT(D1)", False),
        "E2": F("E1+1", datetime.date(2024, 3, 1), style=DATE), "F2": Styled(45351, ISO_DATE), "G2": -1e-7, "H2": 1e20,
    }
    data = workbook([Sheet("S", cells)], date1904=date1904)
    theirs = openpyxl.load_workbook(io.BytesIO(data), data_only=True)["S"]
    ours = xlsx.read("s.xlsx", data).sheets[0].cells
    for row in theirs.iter_rows():
        for cell in row:
            if cell.value is None:
                continue
            value, expected = ours[(cell.row, cell.column)].value, cell.value
            # openpyxl gives a date as midnight of that day
            if isinstance(value, datetime.date) and not isinstance(value, datetime.datetime):
                value = datetime.datetime.combine(value, datetime.time())
            assert (value, type(value)) == (expected, type(expected)), cell.coordinate
