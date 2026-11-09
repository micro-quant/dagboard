"""python -m bridge_core.analysis <file>: prints a notebook's, a module's, a workbook's or a CSV file's analysis, or a project's overview, as JSON (bridge_core.analysis)."""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Sequence

from bridge_core.analysis import (
    AnalysisError,
    analyze,
    analyze_project,
    analyze_sheet,
    sheet,
    to_json,
)


def main(argv: Sequence[str] | None = None) -> None:
    """Prints the analysis of the file the command line names, or exits saying why it can't."""
    parser = argparse.ArgumentParser(prog="python -m bridge_core.analysis", description=__doc__.split(": ", 1)[1])
    parser.add_argument("file", help="a Jupyter notebook (.ipynb), a Python module (.py), an Excel workbook (.xlsx, .xlsm), a CSV file (.csv) or a project's zip (.zip)")
    parser.add_argument("--member", help="for a zip, the path of the file in it to analyse instead of the project")
    args = parser.parse_args(argv)
    try:
        with open(args.file, "rb") as f:
            data = f.read()
    except OSError as err:
        sys.exit(f"bridge_core.analysis: can't read {args.file}: {err.strerror}")
    name = os.path.basename(args.file)
    try:
        if name.lower().endswith(".zip") and args.member is None:
            analysis = analyze_project(name, data)
        elif sheet.is_sheet(args.member or name):
            analysis = analyze_sheet(name, data, args.member)
        else:
            analysis = analyze(name, data, args.member)
    except AnalysisError as err:
        sys.exit(f"bridge_core.analysis: {err}")
    sys.stdout.write(to_json(analysis))


if __name__ == "__main__":
    main()
