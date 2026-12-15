"""The runner gives the answers faasd-worker's handler gives for the compute path (its handler_test.py).

faasd-worker's own tests for the gRPC servicer, the call pool and the egress proxy's CA bundle stay
there, with that code.
"""

import logging
import os
import sys
import tempfile
import time
import types
import unittest

import faasd_pb2
import runtime_pb2
import type_system_pb2 as tspb

import bridge_core.importer as importer
import bridge_core.runner as runner
from bridge_core.encoder import obj_to_value

fn_code = """
# Comment
x = 2
def handle(a:str, y:int=5) -> str:
    "function doc x*y"
    return a + str(x*y)
"""

fn_code_2 = """
import pandas as pd

def handle() -> pd.DataFrame:
    return pd.DataFrame([{'a': False}])
"""

square_code = """
def handle(x=5):
    return x**2
"""

code_with_typed_dict_return = """
from typing import TypedDict

# Define the structure of the dictionary using TypedDict
class Example(TypedDict):
    a: str
    b: int
    c: bool

def handle() -> Example:
    return {"a": "hi", "b": 10, "c": True}
"""

tz_changing_code = """
import os
import time

def handle() -> int:
    os.environ["TZ"] = "EST+05"
    time.tzset()
    return -time.timezone
"""

warning_code = """
import warnings

def handle() -> int:
    warnings.warn("thin data: 3 rows")
    return 1
"""

raising_code = """
def handle(window: int = 400):
    raise ValueError(f"window ({window}) is longer than the history")
"""

secret_code = """
import os

def handle():
    raise RuntimeError("403 for url: https://api.test/data?key=" + os.environ["API_KEY"] + "&region=" + os.environ["REGION"])
"""

long_message_code = """
def handle():
    raise ValueError("x" * 1000)
"""

empty_message_code = """
def handle():
    raise ValueError()
"""

env_code = """
import os

def handle() -> str:
    print("start " + os.environ["CALL_ID"])
    print("end " + os.environ["CALL_ID"])
    return ",".join(sorted(os.environ))
"""

printing_code = """
import os
import sys

def handle() -> str:
    print("key=" + os.environ["API_KEY"])
    print("warning: " + os.environ["API_KEY"] + " expires soon", file=sys.stderr)
    return "done"
"""

leaking_code = """
import os

def handle():
    print("key=" + os.environ["API_KEY"])
    raise RuntimeError("403 for key " + os.environ["API_KEY"])
"""

unencodable_code = """
def handle():
    return object()
"""

import_env_code = """
import os

AT_IMPORT = ",".join(f"{name}={value}" for name, value in sorted(os.environ.items()))
print("imported with key=" + os.environ.get("API_KEY", "-"))

def handle() -> str:
    print("handled")
    return AT_IMPORT
"""

import_raising_code = """
import os

print("connecting with key=" + os.environ["API_KEY"])
raise RuntimeError("403 for key " + os.environ["API_KEY"])

def handle():
    pass
"""

import_env_doc_code = """
import os

def handle():
    pass

handle.__doc__ = "env: " + ",".join(sorted(os.environ))
"""

env_changing_code = """
import os

os.environ["SET_AT_IMPORT"] = "1"

def handle() -> str:
    os.environ["SET_IN_HANDLE"] = "1"
    del os.environ["API_KEY"]
    return "done"
"""

counting_code = """
calls = []

def handle() -> int:
    calls.append(1)
    return len(calls)
"""


one_input_code = """
def handle(a: str) -> str:
    return a
"""


class Testing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        modules = {
            "runner_test_raising": raising_code,
            "runner_test_leaking": leaking_code,
            "runner_test_one_input": one_input_code,
        }
        for name, code in modules.items():
            module = types.ModuleType(name)
            exec(code, module.__dict__)
            importer.save_module(module, code)
            cls.addClassCleanup(importer.delete_function, name)

    def test_compute_tmp_fn2(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=fn_code_2,
            function_name="runner.test.fn2",
            inputs={"items": []},
        )
        # when
        results = runner.compute_tmp_fn(request)
        # then
        self.assertEqual(results.outputs.items[0].value.dataframe.arrays[0].bools.items[0], False)

    def test_compute_tmp_fn_default_as_declared_float(self):
        # A run that sends no value for a defaulted input, as the brick editor's does, gets
        # the int default's answer as the float the brick declares
        request = faasd_pb2.ComputeTmpFnRequest(
            code="def handle(x: float = 2) -> float: return x * 21",
            function_name="runner.test.times21",
            inputs={"items": []},
        )
        scalar = runner.compute_tmp_fn(request).outputs.items[0].value.scalar
        self.assertEqual(scalar.WhichOneof("union"), "float")
        self.assertEqual(scalar.float, 42.0)

    def test_compute_tmp_fn(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=fn_code,
            function_name="runner.test.fn",
            inputs={"items": [{"name": "a", "value": {"scalar": {"string": "hi"}}}]},
        )
        # when
        results = runner.compute_tmp_fn(request)
        # then
        self.assertEqual(results.outputs.items[0].value.scalar.string, "hi10")

        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=square_code,
            function_name="runner.test.square",
            inputs={"items": [{"name": "x", "value": {"scalar": {"int": 3}}}]},
        )
        # when
        results = runner.compute_tmp_fn(request)
        # then
        self.assertEqual(results.outputs.items[0].value.scalar.int, 9)

        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=code_with_typed_dict_return,
            function_name="runner.test.typed_dict",
            inputs={"items": []},
        )
        # when
        results = runner.compute_tmp_fn(request).outputs
        # then
        self.assertEqual(results.items[0].name, "a")
        self.assertEqual(results.items[0].value.scalar.string, "hi")
        self.assertEqual(results.items[1].name, "b")
        self.assertEqual(results.items[1].value.scalar.int, 10)
        self.assertEqual(results.items[2].name, "c")
        self.assertEqual(results.items[2].value.scalar.bool, True)

    def test_compute_tmp_fn_var_positional_and_var_keyword_inputs(self):
        """A brick's *args input, a list, is given by position, after the inputs before it, and its **kwargs input,
        a map, as keywords"""

        def compute(code, items):
            request = faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.var", inputs={"items": items})
            response = runner.compute_tmp_fn(request)
            self.assertFalse(response.HasField("error"), response.error.message)
            return response.outputs.items[0].value.scalar

        def ints(*values):
            return {"series": {"values": {"ints": {"items": list(values)}}}}

        self.assertEqual(
            compute("def handle(*xs: int) -> int:\n    return sum(xs)\n", [{"name": "xs", "value": ints(1, 2, 3)}]).int,
            6,
        )
        self.assertEqual(
            compute(
                "def handle(n: int, *xs: int) -> int:\n    return n * 10 + sum(xs)\n",
                [{"name": "n", "value": {"scalar": {"int": 1}}}, {"name": "xs", "value": ints(1, 2)}],
            ).int,
            13,
        )
        self.assertEqual(
            compute("def handle(n: int = 4, *xs: int) -> int:\n    return n * 10 + sum(xs)\n", [{"name": "xs", "value": ints(1)}]).int,
            41,
        )
        weights, _ = obj_to_value({"a": 1.0, "b": 2.0}, tspb.DataType(multimap=tspb.MultiMapType(values=tspb.ScalarType.FLOAT)))
        self.assertEqual(
            compute(
                "def handle(**kw: float) -> str:\n    return ','.join(f'{k}={v}' for k, v in sorted(kw.items()))\n",
                [{"name": "kw", "value": weights}],
            ).string,
            "a=1.0,b=2.0",
        )
        self.assertEqual(compute("def handle(*xs: int) -> int:\n    return len(xs)\n", []).int, 0)

    def test_compute_tmp_fn_keyword_only_inputs(self):
        """A keyword-only parameter, after a bare *, gets its input by name, or its default"""
        code = "def handle(n: int, *, scale: int = 10) -> int:\n    return n * scale\n"

        def compute(inputs):
            request = faasd_pb2.ComputeTmpFnRequest(
                code=code, function_name="runner.test.keyword_only", inputs={"items": inputs}
            )
            response = runner.compute_tmp_fn(request)
            self.assertFalse(response.HasField("error"), response.error.message)
            return response.outputs.items[0].value.scalar.int

        n = {"name": "n", "value": {"scalar": {"int": 3}}}
        self.assertEqual(compute([n, {"name": "scale", "value": {"scalar": {"int": 2}}}]), 6)
        self.assertEqual(compute([n]), 30)

    def test_compute_tmp_fn_error_without_the_input_before_var_positional(self):
        """A required input before *args that has no value is the call's error, rather than one of the list's values"""
        request = faasd_pb2.ComputeTmpFnRequest(
            code="def handle(n: int, *xs: int) -> int:\n    return n + sum(xs)\n",
            function_name="runner.test.var",
            inputs={"items": [{"name": "xs", "value": {"series": {"values": {"ints": {"items": [5]}}}}}]},
        )
        self.assertEqual(
            runner.compute_tmp_fn(request).error.message,
            "TypeError: handle() missing 1 required positional argument: 'n' (line 0 in runner.test.var)",
        )

    def test_compute_tmp_fn_error_shows_the_exception(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=raising_code,
            function_name="runner.test.raising",
            inputs={"items": []},
        )
        # when
        error = runner.compute_tmp_fn(request).error
        # then
        self.assertEqual(
            error.message,
            "ValueError: window (400) is longer than the history (line 3 in runner.test.raising)",
        )
        self.assertEqual(error.code, "2")
        self.assertEqual(error.details["error_on_line"], "3")
        self.assertEqual(
            error.details["stacktrace"],
            "Traceback (most recent call last):\n"
            '  File "/runner/test/raising.py", Line 3, in handle\n'
            '    raise ValueError(f"window ({window}) is longer than the history")\n'
            "ValueError: window (400) is longer than the history\n",
        )

    def test_compute_tmp_fn_error_through_long_exec_code(self):
        # exec's code is "<string>" too, with more lines than the brick: its frame keeps its own name, and the brick's
        # error comes back, not an IndexError
        code = 'def handle() -> int:\n    x = 1\n    exec("\\n" * 20 + "raise ValueError(\'from exec\')")\n'
        error = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.execd")).error
        self.assertEqual(error.message, "ValueError: from exec (line 3 in runner.test.execd)")
        self.assertEqual(
            error.details["stacktrace"],
            "Traceback (most recent call last):\n"
            '  File "/runner/test/execd.py", Line 3, in handle\n'
            '    exec("\\n" * 20 + "raise ValueError(\'from exec\')")\n'
            '  File "<string>", Line 21, in <module>\n'
            "ValueError: from exec\n",
        )

    def test_compute_tmp_fn_error_through_short_exec_code(self):
        # exec's line 5 isn't the brick's line 5
        code = 'def handle() -> int:\n    exec("a = 1\\nb = 2\\nc = 3\\nd = 4\\nraise ValueError(\'five\')")\n    return 1\n\n\n'
        error = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.execd")).error
        self.assertEqual(
            error.details["stacktrace"],
            "Traceback (most recent call last):\n"
            '  File "/runner/test/execd.py", Line 2, in handle\n'
            '    exec("a = 1\\nb = 2\\nc = 3\\nd = 4\\nraise ValueError(\'five\')")\n'
            '  File "<string>", Line 5, in <module>\n'
            "ValueError: five\n",
        )

    def test_compute_tmp_fn_error_shows_what_it_was_raised_from(self):
        # as Python's traceback: the cause first, then the sentence, then the exception raised from it
        code = 'def handle() -> int:\n    try:\n        {}["k"]\n    except KeyError as e:\n        raise ValueError("bad config") from e\n'
        error = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.cause")).error
        self.assertEqual(error.message, "ValueError: bad config (line 5 in runner.test.cause)")
        self.assertEqual(error.details["error_on_line"], "5")
        self.assertEqual(
            error.details["stacktrace"],
            "Traceback (most recent call last):\n"
            '  File "/runner/test/cause.py", Line 3, in handle\n'
            '    {}["k"]\n'
            "KeyError: 'k'\n"
            "\n"
            "The above exception was the direct cause of the following exception:\n"
            "\n"
            "Traceback (most recent call last):\n"
            '  File "/runner/test/cause.py", Line 5, in handle\n'
            '    raise ValueError("bad config") from e\n'
            "ValueError: bad config\n",
        )

    def test_compute_tmp_fn_error_shows_what_it_was_raised_while_handling(self):
        code = "def handle() -> int:\n    try:\n        1 / 0\n    except ZeroDivisionError:\n        raise ValueError()\n"
        trace = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="t.ctx")).error.details[
            "stacktrace"
        ]
        self.assertEqual(
            trace.splitlines(),
            [
                "Traceback (most recent call last):",
                '  File "/t/ctx.py", Line 3, in handle',
                "    1 / 0",
                "ZeroDivisionError: division by zero",
                "",
                "During handling of the above exception, another exception occurred:",
                "",
                "Traceback (most recent call last):",
                '  File "/t/ctx.py", Line 5, in handle',
                "    raise ValueError()",
                # no ": " after an exception without a message, as in Python
                "ValueError",
            ],
        )
        # raise ... from None hides it
        hidden = code.replace("raise ValueError()", "raise ValueError() from None")
        trace = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=hidden, function_name="t.ctx")).error.details[
            "stacktrace"
        ]
        self.assertNotIn("ZeroDivisionError", trace)

    def test_compute_tmp_fn_error_shows_its_notes(self):
        code = 'def handle() -> int:\n    e = ValueError("x")\n    e.add_note("hint: check the column")\n    raise e\n'
        trace = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="t.notes")).error.details[
            "stacktrace"
        ]
        self.assertTrue(trace.endswith("ValueError: x\nhint: check the column\n"), trace)

    def test_compute_tmp_fn_recursion_error_counts_the_repeated_frames(self):
        code = "def handle() -> int:\n    def f(n):\n        return f(n + 1)\n    return f(0)\n"
        error = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="t.rec")).error
        lines = error.details["stacktrace"].splitlines()
        self.assertEqual(error.details["error_on_line"], "4")
        self.assertEqual(
            lines[:9],
            [
                "Traceback (most recent call last):",
                '  File "/t/rec.py", Line 4, in handle',
                "    return f(0)",
                '  File "/t/rec.py", Line 3, in f',
                "    return f(n + 1)",
                '  File "/t/rec.py", Line 3, in f',
                "    return f(n + 1)",
                '  File "/t/rec.py", Line 3, in f',
                "    return f(n + 1)",
            ],
        )
        self.assertRegex(lines[9], r"^  \[Previous line repeated \d+ more times\]$")
        self.assertEqual(lines[10:], ["RecursionError: maximum recursion depth exceeded"])

    def test_compute_tmp_fn_error_through_a_dataclass_init(self):
        # the __init__ that dataclasses compiles is "<string>" too: it shows no line of the brick
        code = (
            "from dataclasses import dataclass\n"
            "@dataclass\n"
            "class P:\n"
            "    x: int\n"
            "    def __post_init__(self):\n"
            "        if self.x < 0:\n"
            '            raise ValueError("negative")\n'
            "def handle() -> int:\n"
            "    P(-1)\n"
            "    return 1\n"
        )
        error = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.dc")).error
        self.assertEqual(error.message, "ValueError: negative (line 9 in runner.test.dc)")
        lines = error.details["stacktrace"].splitlines()
        # the __init__'s line number is the generated code's, which can differ between Python versions
        self.assertRegex(lines[3], r'^  File "<string>", Line \d+, in __init__$')
        self.assertEqual(
            lines[:3] + lines[4:],
            [
                "Traceback (most recent call last):",
                '  File "/runner/test/dc.py", Line 9, in handle',
                "    P(-1)",
                '  File "/runner/test/dc.py", Line 7, in __post_init__',
                '    raise ValueError("negative")',
                "ValueError: negative",
            ],
        )

    def test_compute_tmp_fn_error_in_a_dataclass_default_factory(self):
        # the brick's lambda is the brick's, though the dataclass's __init__ calls it
        code = (
            "from dataclasses import dataclass, field\n"
            "@dataclass\n"
            "class P:\n"
            "    x: float = field(default_factory=lambda: 1 / 0)\n"
            "def handle() -> int:\n"
            "    P()\n"
            "    return 1\n"
        )
        error = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.dc")).error
        lines = error.details["stacktrace"].splitlines()
        self.assertRegex(lines[3], r'^  File "<string>", Line \d+, in __init__$')
        self.assertEqual(
            lines[:3] + lines[4:],
            [
                "Traceback (most recent call last):",
                '  File "/runner/test/dc.py", Line 6, in handle',
                "    P()",
                '  File "/runner/test/dc.py", Line 4, in <lambda>',
                "    x: float = field(default_factory=lambda: 1 / 0)",
                "ZeroDivisionError: division by zero",
            ],
        )

    def test_compute_error_keeps_a_library_bricks_stacktrace(self):
        # a library brick's frames are its file's, with its lines, as traceback shows them
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = os.path.join(folder.name, "runner_test_from_file.py")
        with open(path, "w") as file:
            file.write(raising_code)
        module = types.ModuleType("runner_test_from_file")
        exec(compile(raising_code, path, "exec"), module.__dict__)
        importer.save_module(module, raising_code)
        self.addCleanup(importer.delete_function, "runner_test_from_file")
        request = faasd_pb2.ComputeWorkerRequest(
            request=faasd_pb2.ComputeRequest(function_id="runner_test_from_file", inputs={"items": []}),
        )
        error = runner.compute(request).error
        self.assertEqual(
            error.details["stacktrace"],
            "Traceback (most recent call last):\n"
            f'  File "{path}", Line 3, in handle\n'
            '    raise ValueError(f"window ({window}) is longer than the history")\n'
            "ValueError: window (400) is longer than the history\n",
        )

    def test_compute_error_shows_the_exception(self):
        # given
        request = faasd_pb2.ComputeWorkerRequest(
            request=faasd_pb2.ComputeRequest(function_id="runner_test_raising", inputs={"items": []}),
        )
        # when
        error = runner.compute(request).error
        # then
        self.assertEqual(
            error.message,
            "ValueError: window (400) is longer than the history (line 3 in runner_test_raising)",
        )

    def test_compute_tmp_fn_error_masks_secure_env_vars(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=secret_code,
            function_name="runner.test.secret",
            inputs={"items": []},
            env_vars=[
                runtime_pb2.EnvironmentVariable(name="API_KEY", value="s3cr3t/k=y", secure=True),
                runtime_pb2.EnvironmentVariable(name="REGION", value="europe-west1"),
            ],
        )
        # when
        error = runner.compute_tmp_fn(request).error
        # then
        self.assertEqual(
            error.message,
            "RuntimeError: 403 for url: https://api.test/data?key=***&region=europe-west1 (line 5 in runner.test.secret)",
        )
        self.assertIn("key=***&region=europe-west1", error.details["stacktrace"])
        self.assertNotIn("s3cr3t", error.details["stacktrace"])

    def test_compute_tmp_fn_masks_secure_env_vars_in_logs(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=printing_code,
            function_name="runner.test.printing",
            inputs={"items": []},
            with_stdouterr=True,
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="s3cr3t/k=y", secure=True)],
        )
        # when
        logs = runner.compute_tmp_fn(request).logs
        # then
        self.assertEqual(
            [(entry.type, entry.message) for entry in logs],
            [(faasd_pb2.LogEntry.STDOUT, "key=***"), (faasd_pb2.LogEntry.STDERR, "warning: *** expires soon")],
        )

    def test_compute_tmp_fn_masks_each_line_of_a_multi_line_secret_in_logs(self):
        # given
        key = "-----BEGIN TEST SECRET-----\nline-of-a-made-up-secret\n-----END TEST SECRET-----\n"
        request = faasd_pb2.ComputeTmpFnRequest(
            code=printing_code,
            function_name="runner.test.printing",
            inputs={"items": []},
            with_stdouterr=True,
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value=key, secure=True)],
        )
        # when
        logs = runner.compute_tmp_fn(request).logs
        # then
        self.assertEqual(
            [entry.message for entry in logs],
            ["key=***", "***", "***", "", "warning: ***", "***", "***", " expires soon"],
        )

    def test_compute_error_masks_secure_env_vars_in_logs_and_details(self):
        # given
        request = faasd_pb2.ComputeWorkerRequest(
            request=faasd_pb2.ComputeRequest(function_id="runner_test_leaking", inputs={"items": []}),
            with_stdouterr=True,
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="s3cr3t/k=y", secure=True)],
        )
        # when
        response = runner.compute(request)
        # then
        self.assertEqual([entry.message for entry in response.logs], ["key=***"])
        self.assertEqual(response.error.message, "RuntimeError: 403 for key *** (line 6 in runner_test_leaking)")
        self.assertIn("RuntimeError: 403 for key ***", response.error.details["stacktrace"])
        self.assertNotIn("s3cr3t", response.error.details["stacktrace"])

    def test_error_has_logs_only_with_stdouterr(self):
        # given
        request = faasd_pb2.ComputeWorkerRequest(
            request=faasd_pb2.ComputeRequest(function_id="runner_test_leaking", inputs={"items": []}),
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="k")],
        )
        # when
        response = runner.compute(request)
        # then
        self.assertTrue(response.HasField("error"))
        self.assertEqual(list(response.logs), [])

    def test_outputs_always_have_logs(self):
        # given: as in faasd-worker, with_stdouterr only decides for an error
        request = faasd_pb2.ComputeTmpFnRequest(
            code=printing_code,
            function_name="runner.test.printing",
            inputs={"items": []},
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="k")],
        )
        # when
        response = runner.compute_tmp_fn(request)
        # then
        self.assertEqual(response.outputs.items[0].value.scalar.string, "done")
        self.assertEqual([entry.message for entry in response.logs], ["key=k", "warning: k expires soon"])

    def test_a_library_bricks_warning_shows_on_every_call(self):
        # Python remembers a shown warning in the module, which a library brick's call doesn't import again
        module = types.ModuleType("runner_test_warning")
        exec(compile(warning_code, "/lib/runner_test_warning.py", "exec"), module.__dict__)
        importer.save_module(module, warning_code)
        self.addCleanup(importer.delete_function, "runner_test_warning")
        request = faasd_pb2.ComputeWorkerRequest(
            request=faasd_pb2.ComputeRequest(function_id="runner_test_warning", inputs={"items": []}),
        )
        for _ in range(3):
            logs = runner.compute(request).logs
            self.assertEqual(
                [(entry.type, entry.message) for entry in logs],
                [(faasd_pb2.LogEntry.STDERR, "/lib/runner_test_warning.py:5: UserWarning: thin data: 3 rows")],
            )

    def test_a_tmp_bricks_warning_names_the_brick(self):
        request = faasd_pb2.ComputeTmpFnRequest(code=warning_code, function_name="runner.test.warns")
        for _ in range(2):
            logs = runner.compute_tmp_fn(request).logs
            self.assertEqual(
                [entry.message for entry in logs],
                ["/runner/test/warns.py:5: UserWarning: thin data: 3 rows", '  warnings.warn("thin data: 3 rows")'],
            )

    def test_a_warning_from_exec_code_keeps_its_name(self):
        # exec's code is "<string>" too, but its line 3 isn't the brick's
        code = 'import warnings\ndef handle() -> int:\n    exec("x = 1\\nimport warnings\\nwarnings.warn(\'from exec\')")\n    return 1\n'
        logs = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.warns")).logs
        self.assertEqual([entry.message for entry in logs], ["<string>:3: UserWarning: from exec"])

    def print_logs(self, body):
        code = "import sys\ndef handle() -> int:\n" + "".join(f"    {line}\n" for line in body) + "    return 1\n"
        request = faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.prints")
        return [(entry.type, entry.message) for entry in runner.compute_tmp_fn(request).logs]

    def test_print_with_several_arguments_logs_one_line(self):
        # print writes each argument and separator on its own: they make one line, as R's cat does
        out = faasd_pb2.LogEntry.STDOUT
        self.assertEqual(self.print_logs(['print("Total:", 42)']), [(out, "Total: 42")])
        self.assertEqual(self.print_logs(['print("rows", 3, "cols", 2)']), [(out, "rows 3 cols 2")])

    def test_print_without_a_line_end_continues_the_line(self):
        out = faasd_pb2.LogEntry.STDOUT
        self.assertEqual(self.print_logs(['print("a", end="")', 'print("b")']), [(out, "ab")])
        # what's left without a line end is logged when the call ends
        self.assertEqual(self.print_logs(['print("a")', 'print("b", end="")']), [(out, "a"), (out, "b")])

    def test_empty_lines_are_logged(self):
        out = faasd_pb2.LogEntry.STDOUT
        self.assertEqual(self.print_logs(["print()"]), [(out, "")])
        self.assertEqual(
            self.print_logs(['sys.stdout.write("a\\n\\nb\\n")']), [(out, "a"), (out, ""), (out, "b")]
        )

    def test_a_redrawn_line_logs_what_a_terminal_shows(self):
        # a progress bar redraws its line with "\\r": the line is its last frame, and "\\r\\n" is a line end
        out, err = faasd_pb2.LogEntry.STDOUT, faasd_pb2.LogEntry.STDERR
        self.assertEqual(
            self.print_logs(
                ["for i in range(1, 4):", '    sys.stderr.write(f"\\r{i}/3")', 'sys.stderr.write("\\n")']
            ),
            [(err, "3/3")],
        )
        self.assertEqual(self.print_logs(['print("a\\r\\nb\\r")']), [(out, "a"), (out, "b")])

    def test_stdout_and_stderr_keep_their_order(self):
        out, err = faasd_pb2.LogEntry.STDOUT, faasd_pb2.LogEntry.STDERR
        self.assertEqual(
            self.print_logs(['print("loading", end="")', 'print("slow", file=sys.stderr)', 'print(" done")']),
            [(out, "loading"), (err, "slow"), (out, " done")],
        )

    def test_log_handlers_writing_to_stderr_add_no_logs(self):
        # given: a handler that writes to sys.stderr as it is when it logs, as logging's last resort does
        writes = []

        class StderrHandler(logging.Handler):
            def emit(self, record):
                writes.append(record.getMessage())
                if len(writes) <= 10:
                    sys.stderr.write(record.getMessage() + "\n")

        app_log = logging.getLogger("app.runner.test.stderr")
        handler = StderrHandler()
        app_log.addHandler(handler)
        app_log.setLevel(logging.INFO)
        self.addCleanup(app_log.setLevel, logging.NOTSET)
        self.addCleanup(app_log.removeHandler, handler)
        request = faasd_pb2.ComputeTmpFnRequest(
            code=printing_code,
            function_name="runner.test.stderr",
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="k")],
        )
        # when
        response = runner.compute_tmp_fn(request)
        # then
        self.assertEqual([entry.message for entry in response.logs], ["key=k", "warning: k expires soon"])
        self.assertEqual(writes, ["key=k", "warning: k expires soon"])

    def without_root_handlers(self):
        """Takes the root logger's handlers off for the test, such as pytest's, as a host that sets up no logging has
        none, the Pyodide worker's for one."""
        root = logging.getLogger()
        handlers, level = root.handlers[:], root.level
        root.handlers = []

        def restore():
            for handler in root.handlers:
                handler.close()
            root.handlers = handlers
            root.setLevel(level)

        self.addCleanup(restore)

    def test_a_brick_logging_to_the_root_logger_finishes_with_its_lines(self):
        # given: no handler on the root logger, so logging.warning() adds one on the call's stderr
        self.without_root_handlers()
        code = (
            "import logging, os\n"
            "def handle() -> str:\n"
            "    logging.warning('key=%s', os.environ['API_KEY'])\n"
            "    logging.info('not shown at the default level')\n"
            "    return 'ok'\n"
        )
        request = faasd_pb2.ComputeTmpFnRequest(
            code=code,
            function_name="runner.test.root_logger",
            with_stdouterr=True,
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="s3cr3t", secure=True)],
        )
        # when
        response = runner.compute_tmp_fn(request)
        # then: it finishes, and its line is in its logs, masked
        self.assertEqual(response.outputs.items[0].value.scalar.string, "ok")
        self.assertEqual(
            [(entry.type, entry.message) for entry in response.logs],
            [(faasd_pb2.LogEntry.STDERR, "WARNING:root:key=***")],
        )

    def test_a_root_log_handler_writes_to_the_call_that_logs(self):
        # given: a first call adds the root logger's handler on its stderr, at the level it sets, and logs nothing
        self.without_root_handlers()
        configures = "import logging\ndef handle() -> int:\n    logging.basicConfig(level=logging.INFO)\n    return 1\n"
        logs = "import logging\ndef handle(n: int) -> int:\n    logging.info('call %d', n)\n    return n\n"
        first = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=configures, function_name="runner.test.conf"))
        # when: later calls log through it
        later = [
            runner.compute_tmp_fn(
                faasd_pb2.ComputeTmpFnRequest(
                    code=logs,
                    function_name="runner.test.logs",
                    inputs={"items": [{"name": "n", "value": {"scalar": {"int": n}}}]},
                )
            )
            for n in (2, 3)
        ]
        # then: each line is in the logs of the call that logged it, not in the first call's
        self.assertEqual(list(first.logs), [])
        self.assertEqual(
            [[entry.message for entry in call.logs] for call in later], [["INFO:root:call 2"], ["INFO:root:call 3"]]
        )

    def test_bridge_logs_stay_out_of_a_tmp_fns_logs(self):
        # given: bridge_core's records printed to sys.stdout as it is when they're logged, as faasd-worker's patched
        # getLogger does
        class PrintHandler(logging.Handler):
            def emit(self, record):
                print(f"{record.levelname}: {record.getMessage()}")

        bridge_log = logging.getLogger("bridge_core")
        handler = PrintHandler()
        bridge_log.addHandler(handler)
        bridge_log.setLevel(logging.DEBUG)
        self.addCleanup(bridge_log.setLevel, logging.NOTSET)
        self.addCleanup(bridge_log.removeHandler, handler)
        request = faasd_pb2.ComputeTmpFnRequest(code=square_code, function_name="runner.test.square")
        # when
        response = runner.compute_tmp_fn(request)
        # then: the brick prints nothing
        self.assertEqual(response.outputs.items[0].value.scalar.int, 25)
        self.assertEqual(list(response.logs), [])

    def test_error_message_masks_url_encoded_secrets(self):
        env_vars = [runtime_pb2.EnvironmentVariable(name="API_KEY", value="s3cr3t/k=y", secure=True)]
        message = runner.format_error_message(ValueError("bad key s3cr3t%2Fk%3Dy"), 7, "fn", env_vars)
        self.assertEqual(message, "ValueError: bad key *** (line 7 in fn)")

    def test_compute_tmp_fn_error_truncates_long_exceptions(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=long_message_code,
            function_name="runner.test.long",
            inputs={"items": []},
        )
        # when
        error = runner.compute_tmp_fn(request).error
        # then
        text = "ValueError: " + "x" * (runner.MAX_ERROR_TEXT_LENGTH - len("ValueError: ") - 3) + "..."
        self.assertEqual(error.message, f"{text} (line 3 in runner.test.long)")
        self.assertIn("x" * 1000, error.details["stacktrace"])

    def test_compute_tmp_fn_error_without_exception_text(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=empty_message_code,
            function_name="runner.test.empty",
            inputs={"items": []},
        )
        # when
        error = runner.compute_tmp_fn(request).error
        # then
        self.assertEqual(error.message, "ValueError (line 3 in runner.test.empty)")

    def test_compute_tmp_fn_error_without_a_required_input(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(code=one_input_code, function_name="runner.test.missing")
        # when
        error = runner.compute_tmp_fn(request).error
        # then
        self.assertEqual(error.code, "2")
        self.assertEqual(
            error.message,
            "TypeError: handle() missing 1 required positional argument: 'a' (line 0 in runner.test.missing)",
        )
        self.assertEqual(error.details["error_on_line"], "0")
        self.assertEqual(
            error.details["stacktrace"],
            "Traceback (most recent call last):\n"
            "TypeError: handle() missing 1 required positional argument: 'a'\n",
        )

    def test_compute_tmp_fn_error_with_an_unexpected_input(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=one_input_code,
            function_name="runner.test.extra",
            inputs={
                "items": [
                    {"name": "a", "value": {"scalar": {"string": "x"}}},
                    {"name": "b", "value": {"scalar": {"string": "y"}}},
                ]
            },
        )
        # when
        error = runner.compute_tmp_fn(request).error
        # then
        self.assertEqual(error.code, "2")
        self.assertEqual(
            error.message,
            "TypeError: handle() got an unexpected keyword argument 'b' (line 0 in runner.test.extra)",
        )
        self.assertEqual(error.details["error_on_line"], "0")

    def test_compute_error_without_a_required_input(self):
        # given
        request = faasd_pb2.ComputeWorkerRequest(
            request=faasd_pb2.ComputeRequest(function_id="runner_test_one_input", inputs={"items": []}),
        )
        # when
        error = runner.compute(request).error
        # then
        self.assertEqual(error.code, "2")
        self.assertEqual(
            error.message,
            "TypeError: handle() missing 1 required positional argument: 'a' (line 0 in runner_test_one_input)",
        )

    def test_compute_missing_function_raises(self):
        # given
        request = faasd_pb2.ComputeWorkerRequest(
            request=faasd_pb2.ComputeRequest(function_id="runner_test_missing", inputs={"items": []}),
        )
        # then: faasd-worker answers NOT_FOUND with this text
        with self.assertRaises(importer.MissingFunction) as raised:
            runner.compute(request)
        self.assertEqual(str(raised.exception), "\"Missing function 'runner_test_missing'\"")

    def test_compute_tmp_fn_raises_when_a_result_cannot_be_encoded(self):
        # given
        request = faasd_pb2.ComputeTmpFnRequest(code=unencodable_code, function_name="runner.test.unencodable")
        # then: faasd-worker answers INTERNAL
        with self.assertRaises(Exception):
            runner.compute_tmp_fn(request)

    def test_calls_see_only_their_own_env_and_stdout(self):
        os.environ["RUNNER_TEST_HOST_VAR"] = "host"
        self.addCleanup(os.environ.pop, "RUNNER_TEST_HOST_VAR")
        before = dict(os.environ)

        # given
        def compute(call_id):
            request = faasd_pb2.ComputeTmpFnRequest(
                code=env_code,
                function_name="runner.test.env",
                inputs={"items": []},
                with_stdouterr=True,
                env_vars=[
                    runtime_pb2.EnvironmentVariable(name="CALL_ID", value=call_id),
                    runtime_pb2.EnvironmentVariable(name=f"ONLY_{call_id}", value="1"),
                ],
            )
            return runner.compute_tmp_fn(request)

        # when
        responses = {call_id: compute(call_id) for call_id in ("a", "b")}
        # then
        for call_id, response in responses.items():
            self.assertEqual(response.outputs.items[0].value.scalar.string, f"CALL_ID,ONLY_{call_id}")
            self.assertEqual([entry.message for entry in response.logs], [f"start {call_id}", f"end {call_id}"])
        self.assertEqual(dict(os.environ), before)

    def test_tmp_fn_changes_to_env_are_undone(self):
        os.environ["RUNNER_TEST_HOST_VAR"] = "host"
        self.addCleanup(os.environ.pop, "RUNNER_TEST_HOST_VAR")
        before = dict(os.environ)
        # given: a brick that changes os.environ at import and in handle
        request = faasd_pb2.ComputeTmpFnRequest(
            code=env_changing_code,
            function_name="runner.test.env_changing",
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="k")],
        )
        # when
        response = runner.compute_tmp_fn(request)
        # then
        self.assertEqual(response.outputs.items[0].value.scalar.string, "done")
        self.assertEqual(dict(os.environ), before)

    def test_tmp_fn_text_with_undecoded_bytes(self):
        """Text decoded with errors="surrogateescape" keeps the bytes that aren't UTF-8 as
        surrogates: a brick's log and error show each as U+FFFD, and a result holding one
        fails with a reason, rather than the call failing in the bridge"""

        def compute(body):
            code = "import io\nimport pandas as pd\nname = b'Jos\\xe9'.decode('utf-8', 'surrogateescape')\n" + body
            return runner.compute_tmp_fn(
                faasd_pb2.ComputeTmpFnRequest(code=code, function_name="runner.test.latin1", with_stdouterr=True)
            )

        printed = compute("def handle() -> int:\n    print(name)\n    return 1\n")
        self.assertEqual(printed.outputs.items[0].value.scalar.int, 1)
        self.assertEqual([entry.message for entry in printed.logs], ["Jos\ufffd"])
        raised = compute("def handle() -> int:\n    raise ValueError(name)\n")
        self.assertTrue(raised.error.message.startswith("ValueError: Jos\ufffd (line 5"), raised.error.message)
        self.assertIn("Jos\ufffd", raised.error.details["stacktrace"])
        for body, where in [
            ("def handle() -> str:\n    return name\n", "the result"),
            (
                "def handle() -> pd.DataFrame:\n"
                "    return pd.read_csv(io.BytesIO(b'city\\nJos\\xe9\\n'), encoding_errors='surrogateescape')\n",
                "column 'city'",
            ),
        ]:
            with self.subTest(where=where):
                with self.assertRaisesRegex(Exception, f"{where}.*encoding='latin-1'"):
                    compute(body)

    def test_tmp_fn_module_state_is_not_kept_between_calls(self):
        # given: a brick that counts its calls in a module global
        request = faasd_pb2.ComputeTmpFnRequest(code=counting_code, function_name="runner.test.counting")
        # when
        counts = [runner.compute_tmp_fn(request).outputs.items[0].value.scalar.int for _ in range(2)]
        # then: each call imports it afresh
        self.assertEqual(counts, [1, 1])

    @unittest.skipUnless(hasattr(time, "tzset"), "this Python's time module has no tzset")
    def test_tmp_fn_time_zone_change_is_undone(self):
        before = (time.timezone, time.tzname)
        # given: a brick that moves the process to another zone, as a brick printing local times does
        request = faasd_pb2.ComputeTmpFnRequest(code=tz_changing_code, function_name="runner.test.tz_changing")
        # when
        response = runner.compute_tmp_fn(request)
        # then: it ran in its zone, and the process is back in the host's
        self.assertEqual(response.outputs.items[0].value.scalar.int, -5 * 3600)
        self.assertEqual((time.timezone, time.tzname), before)

    def test_working_directory_changes_are_undone(self):
        # given: the hosts' data files, at data/<path> under the working directory, and bricks that move away from it
        with tempfile.TemporaryDirectory() as start, tempfile.TemporaryDirectory() as elsewhere:
            cwd = os.getcwd()
            os.chdir(start)
            # back before the folders are removed: Pyodide's file system refuses to remove the working directory
            try:
                os.mkdir("data")
                with open(os.path.join("data", "x.csv"), "w") as file:
                    file.write("a,b\n")
                reader = 'def handle() -> str:\n    return open("data/x.csv").read()\n'
                movers = {
                    "in handle": f"import os\ndef handle() -> str:\n    os.chdir({elsewhere!r})\n    return 'moved'\n",
                    "at import": f"import os\nos.chdir({elsewhere!r})\ndef handle() -> str:\n    return 'moved'\n",
                }
                for where, mover in movers.items():
                    with self.subTest(where=where):
                        # when
                        moved = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=mover, function_name="t.mover"))
                        read = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=reader, function_name="t.reader"))
                        # then: the next brick starts where the first one did
                        self.assertEqual(moved.outputs.items[0].value.scalar.string, "moved")
                        self.assertEqual(read.outputs.items[0].value.scalar.string, "a,b\n")
                        self.assertEqual(os.path.realpath(os.getcwd()), os.path.realpath(start))
                # a description imports the code too
                runner.extract_tmp_fn_metadata(faasd_pb2.ExtractTmpFnMetadataRequest(code=movers["at import"]))
                self.assertEqual(os.path.realpath(os.getcwd()), os.path.realpath(start))
            finally:
                os.chdir(cwd)

    def test_logging_disable_at_import_is_undone(self):
        self.addCleanup(logging.disable, logging.root.manager.disable)
        logging.disable(logging.NOTSET)
        # given: a brick that silences logging at its top level
        code = "import logging\nlogging.disable(logging.CRITICAL)\ndef handle() -> int:\n    return 1\n"
        # when: it's described, and computed
        runner.extract_tmp_fn_metadata(faasd_pb2.ExtractTmpFnMetadataRequest(code=code))
        described = logging.root.manager.disable
        runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="t.silencer"))
        # then: the bricks after it, and the host, log as before
        self.assertEqual(described, logging.NOTSET)
        self.assertEqual(logging.root.manager.disable, logging.NOTSET)

    def test_working_directory_removed_by_a_brick(self):
        # given: a brick that removes the folder it runs in
        cwd = os.getcwd()
        self.addCleanup(os.chdir, cwd)
        start = tempfile.mkdtemp()
        os.chdir(start)
        code = f"import os\ndef handle() -> str:\n    os.chdir('/')\n    os.rmdir({start!r})\n    return 'gone'\n"
        # when
        response = runner.compute_tmp_fn(faasd_pb2.ComputeTmpFnRequest(code=code, function_name="t.remover"))
        # then: it answers, with nowhere to go back to
        self.assertEqual(response.outputs.items[0].value.scalar.string, "gone")

    def test_tmp_fn_import_sees_only_its_own_calls_env(self):
        os.environ["RUNNER_TEST_HOST_VAR"] = "host"
        self.addCleanup(os.environ.pop, "RUNNER_TEST_HOST_VAR")
        before = dict(os.environ)

        # given: the same code, as one pool process gets it for calls with other env vars
        def compute(key):
            request = faasd_pb2.ComputeTmpFnRequest(
                code=import_env_code,
                function_name="runner.test.import_env",
                env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value=key, secure=True)],
            )
            return runner.compute_tmp_fn(request)

        # when
        responses = {key: compute(key) for key in ("key-a", "key-b")}
        # then: what it read at import is the call's, and what it printed is in the call's logs, masked
        for key, response in responses.items():
            self.assertEqual(response.outputs.items[0].value.scalar.string, f"API_KEY={key}")
            self.assertEqual([entry.message for entry in response.logs], ["imported with key=***", "handled"])
        self.assertEqual(dict(os.environ), before)

    def test_tmp_fn_import_failure_is_raised_masked(self):
        before = dict(os.environ)
        writes = []

        class Handler(logging.Handler):
            def emit(self, record):
                writes.append(record.getMessage())

        app_log = logging.getLogger("app.runner.test.import_raising")
        handler = Handler()
        app_log.addHandler(handler)
        app_log.setLevel(logging.INFO)
        self.addCleanup(app_log.setLevel, logging.NOTSET)
        self.addCleanup(app_log.removeHandler, handler)
        # given
        request = faasd_pb2.ComputeTmpFnRequest(
            code=import_raising_code,
            function_name="runner.test.import_raising",
            with_stdouterr=True,
            env_vars=[runtime_pb2.EnvironmentVariable(name="API_KEY", value="s3cr3t/k=y", secure=True)],
        )
        # then: faasd-worker answers INTERNAL with this text
        with self.assertRaises(runner.BrickImportError) as raised:
            runner.compute_tmp_fn(request)
        self.assertEqual(str(raised.exception), "403 for key ***")
        self.assertEqual(writes, ["connecting with key=***"])
        self.assertEqual(dict(os.environ), before)

    def test_extract_tmp_fn_metadata_imports_with_no_env(self):
        os.environ["RUNNER_TEST_HOST_VAR"] = "host"
        self.addCleanup(os.environ.pop, "RUNNER_TEST_HOST_VAR")
        before = dict(os.environ)
        # given
        request = faasd_pb2.ExtractTmpFnMetadataRequest(code=import_env_doc_code)
        # when
        meta = runner.extract_tmp_fn_metadata(request)
        # then
        self.assertEqual(meta.doc, "env: ")
        self.assertEqual(dict(os.environ), before)

    def test_extract_tmp_fn_metadata(self):
        # given
        request = faasd_pb2.ExtractTmpFnMetadataRequest(code=fn_code, function_id="runner.test.fn")
        # when
        meta = runner.extract_tmp_fn_metadata(request)
        # then
        self.assertEqual(meta.doc, "function doc x*y")
        self.assertEqual([i.name for i in meta.inputs], ["a", "y"])
        self.assertEqual(meta.inputs[1].spec.default_value.scalar.int, 5)
        self.assertEqual([(o.name, o.data_type.WhichOneof("union")) for o in meta.outputs], [("", "scalar")])

    def test_extract_tmp_fn_metadata_gives_a_copy(self):
        request = faasd_pb2.ExtractTmpFnMetadataRequest(code=fn_code)
        runner.extract_tmp_fn_metadata(request).doc = "changed"
        self.assertEqual(runner.extract_tmp_fn_metadata(request).doc, "function doc x*y")
