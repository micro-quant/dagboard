"""The importer loads a library's bricks from a folder, as faasd-worker loads one when it starts and
as the Pyodide workers will: each brick by its module path, after the bricks it imports, which
modulefinder finds."""

import sys
import time
from contextlib import contextmanager

import pytest

import bridge_core.importer as importer

AREA = "def handle(w: float, h: float) -> float:\n    return w * h\n"
# os.walk lists shapes/ before shapes/flat/, so only the dependency puts area first
VOLUME = (
    "from shapes.flat.area import handle as area\n\n\n"
    "def handle(w: float, h: float, d: float) -> float:\n    return area(w, h) * d\n"
)
LIBRARY = {
    "shapes/__init__.py": "",
    "shapes/volume.py": VOLUME,
    "shapes/flat/__init__.py": "",
    "shapes/flat/area.py": AREA,
}


# Two bricks that import each other, as Python allows. Each notes in the package that its code ran.
PING = (
    "import loop.pong\n\nloop.RUNS.append(__name__)\n\n\n"
    "def handle(n: int) -> int:\n    return 0 if n <= 0 else loop.pong.handle(n - 1) + 1\n"
)
PONG = (
    "import loop.ping\n\nloop.RUNS.append(__name__)\n\n\n"
    "def handle(n: int) -> int:\n    return 0 if n <= 0 else loop.ping.handle(n - 1) + 1\n"
)
CYCLE = {
    "loop/__init__.py": "RUNS = []\n",
    "loop/ping.py": PING,
    "loop/pong.py": PONG,
}


def write_library(folder, files):
    for path, source in files.items():
        (folder / path).parent.mkdir(parents=True, exist_ok=True)
        (folder / path).write_text(source)


def forget_library(package):
    for name in [n for n in sys.modules if n == package or n.startswith(package + ".")]:
        del sys.modules[name]
    for name in [n for n in importer._modules_store if n.startswith(package + ".")]:
        del importer._modules_store[name]


@pytest.fixture
def library(tmp_path):
    write_library(tmp_path, LIBRARY)
    yield tmp_path
    forget_library("shapes")


@pytest.fixture
def cycle(tmp_path):
    write_library(tmp_path, CYCLE)
    yield tmp_path
    forget_library("loop")


@contextmanager
def deadline(seconds):
    """Raises TimeoutError in the code that runs inside, once it has run for seconds, so that a
    loop that never ends fails the test instead of hanging it. A trace function raises it, which
    works under Pyodide too, where there are no threads or signals."""
    end = time.monotonic() + seconds

    def trace(frame, event, arg):
        if time.monotonic() > end:
            raise TimeoutError(f"still running after {seconds} s")
        return trace

    previous = sys.gettrace()
    sys.settrace(trace)
    try:
        yield
    finally:
        sys.settrace(previous)


def test_finds_the_bricks_a_brick_imports(library):
    deps = importer.find_module_deps("shapes.volume", str(library / "shapes" / "volume.py"))
    assert "shapes.flat.area" in deps


def test_imports_a_library_from_a_folder(library):
    modules = importer.import_modules_from_directory(str(library), include_code=True)
    assert sorted(modules) == ["shapes.flat.area", "shapes.volume"]

    volume, meta, code = importer.find_function("shapes.volume")
    assert volume(2.0, 3.0, 4.0) == 24.0
    assert [i.name for i in meta.inputs] == ["w", "h", "d"]
    assert code == VOLUME
    # area was imported first, so volume calls the brick the importer saved, not a second copy
    area, _, _ = importer.find_function("shapes.flat.area")
    assert sys.modules["shapes.volume"].area is area


def test_imports_bricks_that_import_each_other_once_each(cycle):
    with deadline(10):
        modules = importer.import_modules_from_directory(str(cycle), include_code=False)
    assert sorted(modules) == ["loop.ping", "loop.pong"]

    assert sorted(sys.modules["loop"].RUNS) == ["loop.ping", "loop.pong"]
    ping, _, _ = importer.find_function("loop.ping")
    assert ping(3) == 3
    # each calls the brick the importer saved for the other, which sys.modules holds too
    saved_ping, saved_pong = modules["loop.ping"][0], modules["loop.pong"][0]
    assert sys.modules["loop.ping"] is saved_ping and sys.modules["loop.pong"] is saved_pong
    assert saved_ping.loop.pong is saved_pong and saved_pong.loop.ping is saved_ping


def test_a_brick_that_fails_to_import_in_a_cycle_raises_its_error(tmp_path):
    broken = PING.replace("import loop.pong\n", "import loop.pong\nimport loop.missing\n")
    write_library(tmp_path, {**CYCLE, "loop/ping.py": broken})
    try:
        with deadline(10), pytest.raises(ImportError, match="loop.missing"):
            importer.import_modules_from_directory(str(tmp_path), include_code=False)
        assert "loop.ping" not in sys.modules
        assert importer.find_functions("loop.ping") == {}
    finally:
        forget_library("loop")
