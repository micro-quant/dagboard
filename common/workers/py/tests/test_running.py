"""The runner's parts in bridge_core.running, on their own: the arguments a brick is called with, its logs'
text and lines, the masking of secure env vars, and its error's chain of exceptions and message.

test_runner.py runs them together, through the runner's entry points.
"""

import json

import faasd_pb2
import runtime_pb2

import bridge_core.runner as runner
from bridge_core.running import arguments, brick_code, environment, errors, output, text, warning


def env_vars(*items):
    return [runtime_pb2.EnvironmentVariable(name=name, value=value, secure=secure) for name, value, secure in items]


def test_runner_names_are_the_running_modules():
    for module in (arguments, brick_code, environment, errors, output, text, warning):
        for name, value in vars(module).items():
            if not name.startswith("_") and getattr(value, "__module__", None) == module.__name__:
                assert getattr(runner, name) is value, name


def test_call_arguments_gives_each_input_by_name():
    def handle(a, b=2):
        pass

    assert arguments.call_arguments(handle, {"a": 1}) == ([], {"a": 1}, {})


def test_call_arguments_spreads_a_list_and_a_map():
    def handle(n, *xs, **kw):
        pass

    assert arguments.call_arguments(handle, {"n": 1, "xs": [2, 3], "kw": {"k": 4}}) == ([1, 2, 3], {}, {"k": 4})


def test_call_arguments_uses_a_default_before_the_list():
    def handle(n=4, *xs):
        pass

    assert arguments.call_arguments(handle, {"xs": (1,)}) == ([4, 1], {}, {})


def test_call_arguments_leaves_out_the_list_after_a_missing_input():
    def handle(n, *xs):
        pass

    assert arguments.call_arguments(handle, {"xs": [1]}) == ([], {}, {})


def test_call_arguments_of_a_callable_without_a_signature_are_keywords():
    class NoSignature:
        __signature__ = "not a signature"

        def __call__(self, **kw):
            pass

    assert arguments.call_arguments(NoSignature(), {"x": 1}) == ((), {"x": 1}, {})


def test_terminal_line_keeps_the_text_after_the_last_carriage_return():
    assert output.terminal_line("progress 1\rprogress 2\rdone") == "done"
    assert output.terminal_line("windows line\r") == "windows line"
    assert output.terminal_line("plain") == "plain"


def test_printable_replaces_lone_surrogates():
    assert text.printable("bad \udcff byte") == "bad � byte"
    assert text.printable("fine") == "fine"


def test_mask_secrets_masks_secure_values_plain_and_url_encoded():
    secure = env_vars(("KEY", "s3cr3t/k=y", True), ("PLAIN", "visible", False), ("EMPTY", "", True))
    masked = text.mask_secrets("s3cr3t/k=y in s3cr3t%2Fk%3Dy, visible", secure)
    assert masked == "*** in ***, visible"


def test_mask_secrets_masks_a_secret_that_holds_another_whole():
    secure = env_vars(("SHORT", "abc", True), ("LONG", "abcdef", True))
    assert text.mask_secrets("abcdef abc", secure) == "*** ***"


# A made-up multi-line secret shaped like a key file: a header, two body lines and a footer.
# Its lines are plain words, so the secret scanners that check this code don't take it for a real key.
MULTI_LINE_SECRET = "-----BEGIN TEST SECRET-----\nfirst-line-of-a-made-up-secret\nsecond-line-of-a-made-up-secret\n-----END TEST SECRET-----\n"


def test_mask_secrets_masks_each_line_of_a_multi_line_secret():
    secure = env_vars(("KEY", MULTI_LINE_SECRET, True))
    lines = [text.mask_secrets(line, secure) for line in MULTI_LINE_SECRET.splitlines()]
    assert lines == ["***", "***", "***", "***"]


def test_mask_secrets_masks_a_multi_line_secret_as_json_and_repr_escape_it():
    secure = env_vars(("KEY", MULTI_LINE_SECRET, True))
    assert text.mask_secrets(f"json {json.dumps(MULTI_LINE_SECRET)} repr {MULTI_LINE_SECRET!r}", secure) == 'json "***" repr \'***\''


def test_mask_secrets_masks_the_lines_of_a_json_key_file_but_not_its_braces():
    key_file = '{\n  "private_key": "-----BEGIN PRIVATE KEY-----\\nMIIEvQIB\\n",\n  "client_id": "1234567890"\n}\n'
    secure = env_vars(("KEY", key_file, True))
    lines = [text.mask_secrets(line, secure) for line in key_file.splitlines()]
    assert lines == ["{", "  ***", "  ***", "}"]
    assert "MIIEvQIB" not in text.mask_secrets(repr(key_file), secure)


def test_mask_secrets_keeps_short_lines_of_a_multi_line_secret():
    secure = env_vars(("KEY", "ab\ncd", True))
    assert text.mask_secrets("ab\ncd, ab, cd", secure) == "***, ab, cd"


def test_mask_log_entries_masks_each_message():
    entries = [faasd_pb2.LogEntry(message="key k3y"), faasd_pb2.LogEntry(message="none")]
    text.mask_log_entries(entries, env_vars(("KEY", "k3y", True)))
    assert [entry.message for entry in entries] == ["key ***", "none"]


def test_call_log_holds_a_line_until_it_ends():
    entries = []
    call_log = output.CallLog(entries)
    call_log.write("Total:", faasd_pb2.LogEntry.STDOUT)
    call_log.write(" 42\n", faasd_pb2.LogEntry.STDOUT)
    call_log.write("\n", faasd_pb2.LogEntry.STDOUT)
    assert [entry.message for entry in entries] == ["Total: 42", ""]


def test_call_log_ends_a_line_when_the_other_stream_writes():
    entries = []
    call_log = output.CallLog(entries)
    call_log.write("out", faasd_pb2.LogEntry.STDOUT)
    call_log.write("err\n", faasd_pb2.LogEntry.STDERR)
    call_log.write("tail", faasd_pb2.LogEntry.STDOUT)
    call_log.flush()
    assert [(entry.type, entry.message) for entry in entries] == [
        (faasd_pb2.LogEntry.STDOUT, "out"),
        (faasd_pb2.LogEntry.STDERR, "err"),
        (faasd_pb2.LogEntry.STDOUT, "tail"),
    ]


def test_brick_path_names_a_temporary_brick_by_its_name():
    assert brick_code.brick_path("pricing.options") == "/pricing/options.py"


def test_brick_code_objects_hold_every_function_in_the_code():
    code = "def handle():\n    return (lambda: 1)()\n"
    names = {code_object.co_name for code_object in brick_code.brick_code_objects(code)}
    assert names == {"<module>", "handle", "<lambda>"}


def test_exception_chain_follows_causes_and_contexts_newest_first():
    first, second, third = KeyError("first"), ValueError("second"), TypeError("third")
    second.__context__ = first
    third.__cause__ = second
    assert errors.exception_chain(third) == [(third, None), (second, errors.CAUSE), (first, errors.CONTEXT)]


def test_exception_chain_stops_at_a_suppressed_context_and_at_a_cycle():
    hidden, shown = KeyError("hidden"), ValueError("shown")
    shown.__context__ = hidden
    shown.__suppress_context__ = True
    assert errors.exception_chain(shown) == [(shown, None)]
    a, b = ValueError("a"), ValueError("b")
    a.__context__, b.__context__ = b, a
    assert errors.exception_chain(a) == [(a, None), (b, errors.CONTEXT)]


def test_repeated_line_counts_the_repeats_past_the_cutoff():
    assert errors.repeated_line(errors.RECURSIVE_CUTOFF) == []
    assert errors.repeated_line(errors.RECURSIVE_CUTOFF + 1) == ["  [Previous line repeated 1 more time]"]
    assert errors.repeated_line(errors.RECURSIVE_CUTOFF + 2) == ["  [Previous line repeated 2 more times]"]


def test_exception_text_of_an_exception_whose_str_fails():
    class Unprintable(Exception):
        def __str__(self):
            raise RuntimeError("no text")

    assert errors.exception_text(Unprintable()) == "<exception str() failed>"
    assert errors.exception_text(ValueError("text")) == "text"


def test_format_error_message_masks_before_it_cuts():
    secret = "s3cr3t"
    message = errors.format_error_message(
        ValueError("x" * (errors.MAX_ERROR_TEXT_LENGTH - 20) + secret * 10), 3, "f", env_vars(("KEY", secret, True))
    )
    assert secret[:3] not in message.replace("***", "")
    assert message.endswith("... (line 3 in f)")
    assert len(message) == errors.MAX_ERROR_TEXT_LENGTH + len(" (line 3 in f)")


def test_format_error_message_of_an_exception_without_text():
    assert errors.format_error_message(KeyError(), 0, "f", []) == "KeyError (line 0 in f)"


def test_working_directory_and_set_working_directory_keep_the_folder(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    folder = environment.working_directory()
    (tmp_path / "inner").mkdir()
    monkeypatch.chdir(tmp_path / "inner")
    environment.set_working_directory(folder)
    assert environment.working_directory() == folder
