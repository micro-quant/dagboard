"""The packages a project's requirements files and its pyproject.toml list, and the package each
requirement names, as the project reader gives them."""

from __future__ import annotations

import posixpath
import re
import tomllib

REQUIREMENTS = re.compile(r"(?:^|/)requirements[\w.-]*\.txt$|(?:^|/)requirements/[\w.-]+\.txt$", re.IGNORECASE)
REQUIREMENT_NAME = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?")
# A requirement given as a URL (https://…, git+https://…, file:///…), the name its #egg= gives, and a wheel's or sdist's name
REQUIREMENT_URL = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*://")
EGG = re.compile(r"[#&]egg=([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)")
ARCHIVE_NAME = re.compile(r"([A-Za-z0-9][A-Za-z0-9._-]*?)-[0-9][^/]*\.(?:whl|tar\.gz|tar\.bz2|zip)")


def lists_requirements(path: str) -> bool:
    """Whether a file lists the packages a project needs: a requirements file or a pyproject.toml."""
    return bool(REQUIREMENTS.search(path)) or posixpath.basename(path) == "pyproject.toml"


def requirements_of(path: str, text: str) -> list[dict[str, str]]:
    """The packages a requirements file or a pyproject.toml lists: [{file, name, spec}], in its order."""
    if posixpath.basename(path) == "pyproject.toml":
        specs = pyproject_specs(text)
    elif REQUIREMENTS.search(path):
        specs = requirements_specs(text)
    else:
        specs = []
    found = []
    for spec in specs:
        name = requirement_name(spec.strip())
        if name:
            found.append({"file": path, "name": name, "spec": spec.strip()})
    return found


def pyproject_specs(text: str) -> list[str]:
    """The requirements a pyproject.toml lists, as its project's dependencies and optional
    dependencies, then Poetry's dependencies other than Python itself, or none when it isn't TOML."""
    try:
        config = tomllib.loads(text)
    except (tomllib.TOMLDecodeError, ValueError):
        return []
    specs = []
    project = config.get("project") if isinstance(config.get("project"), dict) else {}
    specs += [s for s in project.get("dependencies", []) if isinstance(s, str)] if isinstance(project.get("dependencies"), list) else []
    optional = project.get("optional-dependencies") if isinstance(project.get("optional-dependencies"), dict) else {}
    specs += [s for group in optional.values() if isinstance(group, list) for s in group if isinstance(s, str)]
    tool = config.get("tool") if isinstance(config.get("tool"), dict) else {}
    poetry = tool.get("poetry") if isinstance(tool.get("poetry"), dict) else {}
    dependencies = poetry.get("dependencies") if isinstance(poetry.get("dependencies"), dict) else {}
    for name, version in dependencies.items():
        if name.lower() != "python":
            specs.append(f"{name}{version}" if isinstance(version, str) and version[:1] in "<>=!~" else name)
    return specs


def requirements_specs(text: str) -> list[str]:
    """The requirements a requirements file lists, one a line, leaving out comments and options."""
    specs = []
    for line in text.splitlines():
        line = line.split(" #")[0].strip()
        if line and not line.startswith(("#", "-")):
            specs.append(line)
    return specs


def requirement_name(spec: str) -> str | None:
    """The package a requirement names, or None for a local path or a URL that names none.

    A URL names its package with #egg=<name>, or with its wheel's or sdist's file name; `name @ url` names name."""
    if REQUIREMENT_URL.match(spec):
        egg = EGG.search(spec)
        if egg:
            return egg.group(1)
        archive = ARCHIVE_NAME.fullmatch(spec.split("#")[0].split("?")[0].rstrip("/").rsplit("/", 1)[-1])
        return archive.group(1) if archive else None
    name = REQUIREMENT_NAME.match(spec)
    if not name or spec[name.end() : name.end() + 1] in ("/", "\\", ":"):
        return None
    return name.group(0)
