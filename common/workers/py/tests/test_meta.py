import inspect
import types
import typing
import unittest

import numpy
import type_system_pb2 as tspb

import bridge_core.encoder as encoder
import bridge_core.importer as importer
from bridge_core.meta import (
    UnknownAnnotation,
    annotation_to_data_type,
    extract_fnmeta,
    parse_str_annotation,
)


class Testing(unittest.TestCase):
    def test_annotation_to_dt(self):
        def chk(ann: typing.GenericAlias, edt):
            dt = annotation_to_data_type(ann)
            self.assertEqual(dt, edt)

        chk(None, None)
        chk(inspect._empty, None)
        chk(int, tspb.DataType(scalar=tspb.ScalarType.INT))
        chk("int", tspb.DataType(scalar=tspb.ScalarType.INT))
        chk(str, tspb.DataType(scalar=tspb.ScalarType.STRING))
        chk("str", tspb.DataType(scalar=tspb.ScalarType.STRING))
        # This is how we can annotate a list
        chk(
            list[str],
            tspb.DataType(
                series=tspb.SeriesType(
                    container=tspb.SeriesContainerType.LIST,
                    values=tspb.ScalarType.STRING,
                )
            ),
        )

        # This is how we can annotate a map
        # If two types are passed, the first one is for the keys
        # And it must be a string
        def f(x: dict[int]):
            pass

        annotation = inspect.get_annotations(f)["x"]
        chk(
            annotation,
            tspb.DataType(multimap=tspb.MultiMapType(values=tspb.ScalarType.INT)),
        )

        def f(x: dict[str, int]):
            pass

        annotation = inspect.get_annotations(f)["x"]
        chk(
            annotation,
            tspb.DataType(multimap=tspb.MultiMapType(values=tspb.ScalarType.INT)),
        )
        # This is how we could annotate a Series
        # First item is the scalar-type of the values
        # The second value is a singleton or tuple with the scalar-types of the index
        chk(
            list[float, list[str]],
            tspb.DataType(
                series=tspb.SeriesType(
                    container=tspb.SeriesContainerType.SERIES,
                    values=tspb.ScalarType.FLOAT,
                    index=[tspb.ScalarType.STRING],
                )
            ),
        )

        def f(x: list[float, list[str, int]]):
            pass

        annotation = inspect.get_annotations(f)["x"]
        chk(
            annotation,
            tspb.DataType(
                series=tspb.SeriesType(
                    container=tspb.SeriesContainerType.SERIES,
                    values=tspb.ScalarType.FLOAT,
                    index=[tspb.ScalarType.STRING, tspb.ScalarType.INT],
                )
            ),
        )

        def f(x: list[float, list[str, int]]):
            pass

        annotation = inspect.get_annotations(f)["x"]
        chk(
            annotation,
            tspb.DataType(
                series=tspb.SeriesType(
                    container=tspb.SeriesContainerType.SERIES,
                    values=tspb.ScalarType.FLOAT,
                    index=[tspb.ScalarType.STRING, tspb.ScalarType.INT],
                )
            ),
        )

        # This is how to annotate an NDArray
        def f(x: numpy.ndarray[float]):
            pass

        annotation = inspect.get_annotations(f)["x"]
        chk(
            annotation,
            tspb.DataType(
                series=tspb.SeriesType(
                    container=tspb.SeriesContainerType.NDARRAY,
                    values=tspb.ScalarType.FLOAT,
                )
            ),
        )

        # This is how to annotate a DataFrame
        def f(x: list[list[float, str], list[str, int]]):
            pass

        annotation = inspect.get_annotations(f)["x"]
        chk(
            annotation,
            tspb.DataType(
                dataframe=tspb.DataFrameType(
                    arrays=[tspb.ScalarType.FLOAT, tspb.ScalarType.STRING],
                    rows_index=[tspb.ScalarType.STRING, tspb.ScalarType.INT],
                )
            ),
        )

    def test_extract_fnmeta(self):
        def chkx(f, edt):
            mod = types.ModuleType("tmp")
            fnmeta = extract_fnmeta(f, mod)
            self.assertEqual(fnmeta.inputs[0].spec.data_type, edt)

        def chkr(f, edt):
            mod = types.ModuleType("tmp")
            fnmeta = extract_fnmeta(f, mod)
            self.assertEqual(fnmeta.outputs[0].data_type, edt)

        # Check annotation of list of varargs
        # This is equivalent to f(x:list[int])
        def f(*x: int):
            pass

        chkx(
            f,
            tspb.DataType(
                series=tspb.SeriesType(
                    container=tspb.SeriesContainerType.LIST, values=tspb.ScalarType.INT
                )
            ),
        )

        # Check annotation of dict kargs
        # This is equivalent to f(x:dict[str, int])
        def f(**x: int):
            pass

        chkx(f, tspb.DataType(multimap=tspb.MultiMapType(values=tspb.ScalarType.INT)))

        # Check results
        def f() -> int:
            pass

        chkr(f, tspb.DataType(scalar=tspb.ScalarType.INT))

        def f() -> list[int]:
            pass

        chkr(
            f,
            tspb.DataType(
                series=tspb.SeriesType(
                    container=tspb.SeriesContainerType.LIST, values=tspb.ScalarType.INT
                )
            ),
        )

        def f(x: int = None) -> int:
            if x is None:
                x = 2
            return x

        chkx(f, tspb.DataType(scalar=tspb.ScalarType.INT))

    def test_typeddict_outputs_under_postponed_annotations(self):
        """A TypedDict's outputs are read under `from __future__ import annotations`, which keeps them as text"""
        _, meta = importer.get_fn(
            "from __future__ import annotations\n"
            "from typing import TypedDict\n"
            "import pandas as pd\n\n\n"
            "class Out(TypedDict):\n"
            "    total: int\n"
            "    table: pd.DataFrame\n\n\n"
            "def handle(x: int = 1) -> Out:\n"
            "    return {'total': x, 'table': pd.DataFrame({'a': [x]})}\n"
        )
        self.assertEqual(
            [(o.name, o.data_type) for o in meta.outputs],
            [
                ("total", tspb.DataType(scalar=tspb.ScalarType.INT)),
                ("table", tspb.DataType(dataframe=tspb.DataFrameType())),
            ],
        )

    def test_parse_str_annotation(self):
        """A hint written as text splits into its type's name and its arguments only at the outer brackets' commas,
        each argument keeping its own brackets, and a hint without brackets has no arguments"""
        self.assertEqual(parse_str_annotation("list[int]"), ("list", ["int"]))
        self.assertEqual(parse_str_annotation("dict[str, list[int]]"), ("dict", ["str", "list[int]"]))
        self.assertEqual(parse_str_annotation("tuple[list[int], list[str]]"), ("tuple", ["list[int]", "list[str]"]))
        self.assertEqual(parse_str_annotation(" dict[ str , list[ int ] ] "), ("dict", ["str", "list[ int ]"]))
        self.assertEqual(
            parse_str_annotation("pd.DataFrame[[float, str], [str, int]]"),
            ("pd.DataFrame", ["[float, str]", "[str, int]"]),
        )
        self.assertEqual(parse_str_annotation("int"), ("int", None))
        self.assertEqual(parse_str_annotation("pd.Series"), ("pd.Series", None))
        self.assertEqual(parse_str_annotation("int | None"), ("int | None", None))
        self.assertEqual(parse_str_annotation("list[int"), ("list[int", None))

    def test_nested_hints_under_postponed_annotations(self):
        """A brick whose hints nest brackets is described the same under `from __future__ import annotations`,
        which keeps them as text"""
        code = (
            "def handle(m: dict[str, list[int]], t: tuple[list[int], list[str]] = None) -> dict[str, list[float]]:\n"
            "    return {}\n"
        )
        _, meta = importer.get_fn(code)
        _, postponed = importer.get_fn("from __future__ import annotations\n\n\n" + code)
        self.assertEqual(postponed, meta)
        self.assertEqual(
            meta.inputs[0].spec.data_type,
            tspb.DataType(
                multimap=tspb.MultiMapType(
                    container=tspb.MultiMapContainerType.MULTIMAP, values=tspb.ScalarType.INT
                )
            ),
        )

    def test_brick_kind_and_secrets(self):
        """A module's brick_kind and brick_secrets mark a Link Brick and name its secrets"""
        _, meta = importer.get_fn("def handle(x: float) -> float:\n    return x\n")
        self.assertEqual((meta.kind, list(meta.secrets)), ("", []))

        _, meta = importer.get_fn(
            "import os\n\n\ndef handle(symbol: str) -> str:\n    return os.environ.get('TWELVEDATA_API_KEY', '')\n\n\n"
            "brick_kind = 'link'\nbrick_secrets = ['TWELVEDATA_API_KEY', 'TWELVEDATA_API_KEY', 'OTHER_KEY']\n"
        )
        self.assertEqual(
            (meta.kind, list(meta.secrets)),
            ("link", ["TWELVEDATA_API_KEY", "OTHER_KEY"]),
        )

        def fails(markers, message):
            with self.assertRaisesRegex(Exception, message):
                importer.get_fn("def handle() -> str:\n    return ''\n\n\n" + markers)

        fails("brick_kind = 'api'\n", r"brick_kind is 'api': it should be 'link'")
        fails("brick_secrets = 'KEY'\n", r"brick_secrets should list")
        fails("brick_secrets = ['two words']\n", r"brick_secrets lists 'two words'")

    def test_brick_cache(self):
        """A module's brick_cache says whether dagger may answer the brick from dagmem"""

        def cache(markers):
            _, meta = importer.get_fn("def handle(x: float) -> float:\n    return x\n\n\n" + markers)
            return meta.cache

        self.assertEqual(cache(""), "")
        self.assertEqual(cache("brick_cache = 'auto'\n"), "")
        self.assertEqual(cache("brick_cache = 'never'\n"), "never")
        self.assertEqual(cache('brick_cache = "always"\n'), "always")

        message = r'brick_cache is %s: it should be "never", "always", or left out'
        for value, shown in (("'no'", "'no'"), ("False", "False"), ("30", "30"), ("'Never'", "'Never'")):
            with self.assertRaisesRegex(Exception, message % shown):
                cache(f"brick_cache = {value}\n")

    def test_fixture_that_cannot_be_encoded(self):
        """An input fixture the encoder can't send logs one warning that names it, and the brick is still described"""
        code = (
            "import pandas as pd\n"
            "def handle(s: pd.Series = None, x: float = 1.0) -> float:\n"
            "    return 1.0\n"
            "input_fixtures = dict(s=object(), x=2.0)\n"
        )
        # assertLogs formats each record without catching errors, so a call logging can't format fails the test.
        with self.assertLogs("bridge_core.meta", level="WARNING") as logs:
            _, meta = importer.get_fn(code)
        self.assertEqual(len(logs.output), 1)
        self.assertRegex(logs.output[0], r"^WARNING:bridge_core\.meta:Cannot encode input_fixtures\['s'\] of handle: ")
        self.assertEqual([i.name for i in meta.inputs], ["s", "x"])
        self.assertFalse(meta.inputs[0].spec.HasField("fixture"))
        self.assertTrue(meta.inputs[1].spec.HasField("fixture"))

    def test_errors_name_the_parameter(self):
        """An annotation, missing hint or default that can't be described names its parameter, and a default that
        doesn't fit its type is called the default, not what the brick returns"""

        def fails(signature, exception, message):
            code = f"import typing\n\n\ndef handle(a: int, {signature}) -> int:\n    return a\n"
            with self.assertRaises(exception) as raised:
                importer.get_fn(code)
            self.assertEqual(str(raised.exception), message)

        fails("b: typing.Literal['x'] = 'x'", UnknownAnnotation, "parameter b: Unknown annotation: typing.Literal")
        fails("b", Exception, "parameter b: Function parameters must contain type hints")
        fails(
            "b: int = 'a'",
            encoder.UnexpectedObjectType,
            "parameter b: the default is a str where the brick declares an int",
        )
        fails(
            "b: str = ['a']",
            encoder.UnexpectedObjectType,
            "parameter b: the default is a list of str where the brick declares a str",
        )
        fails("b: int = 2**70", ValueError, "parameter b: Value out of range: 1180591620717411303424")

    def test_keyword_only_parameter_is_described_as_an_ordinary_one(self):
        """A parameter after a bare * has its type and its default described, as any other parameter has"""

        def handle(prices: list[int], *, window: int = 20, label: str) -> int:
            pass

        fnmeta = extract_fnmeta(handle, types.ModuleType("tmp"))
        self.assertEqual([i.name for i in fnmeta.inputs], ["prices", "window", "label"])
        window, label = fnmeta.inputs[1].spec, fnmeta.inputs[2].spec
        self.assertEqual(window.data_type, tspb.DataType(scalar=tspb.ScalarType.INT))
        self.assertEqual(window.default_value.scalar.int, 20)
        self.assertEqual(label.data_type, tspb.DataType(scalar=tspb.ScalarType.STRING))
        self.assertFalse(label.HasField("default_value"))

    def test_positional_only_parameter_is_refused_with_what_to_change(self):
        """A parameter before a / can't be passed by name, so it can't be an input: the message names it and says
        to remove the /"""
        code = "def handle(a: int, /, b: int = 2) -> int:\n    return a + b\n"
        with self.assertRaises(Exception) as raised:
            importer.get_fn(code)
        self.assertEqual(
            str(raised.exception),
            "parameter a: it is positional-only, so an input can't be passed to it by name: "
            "remove the / that follows it",
        )

    def test_fixture_of_another_type(self):
        """A fixture that doesn't fit its input's type is called the fixture in the warning"""
        with self.assertLogs("bridge_core.meta", level="WARNING") as logs:
            importer.get_fn("def handle(x: int = 1) -> int:\n    return x\ninput_fixtures = {'x': 'a'}\n")
        self.assertEqual(
            logs.output,
            [
                "WARNING:bridge_core.meta:Cannot encode input_fixtures['x'] of handle: "
                "the fixture is a str where the brick declares an int"
            ],
        )
