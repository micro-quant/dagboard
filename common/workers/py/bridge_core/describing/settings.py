"""What a brick's module says about the brick: its kind, whether its results may be cached,
and the secrets it reads."""

import re
import types

# The kinds a brick's module may name in brick_kind; a brick without one is a Logic Brick
BRICK_KINDS = ("link",)
# What a brick's module may say in brick_cache about dagmem's cache: "auto", as its runtime
# environment says, which leaving it out means too; "never"; or "always"
BRICK_CACHES = ("auto", "never", "always")
SECRET_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def brick_kind(module: types.ModuleType) -> str:
    """The kind its module's brick_kind names, such as "link" for a Link Brick, or "" for a Logic Brick."""
    kind = module.__dict__.get("brick_kind")
    if kind is None:
        return ""
    if kind not in BRICK_KINDS:
        raise Exception(
            f"brick_kind is {kind!r}: it should be 'link', for a Link Brick, or left out for a Logic Brick"
        )
    return kind


def brick_cache(module: types.ModuleType) -> str:
    """Whether dagger may cache the brick, from its module's brick_cache: "never", "always", or "" for auto."""
    cache = module.__dict__.get("brick_cache")
    if cache is None:
        return ""
    if not isinstance(cache, str) or cache not in BRICK_CACHES:
        raise Exception(
            f'brick_cache is {cache!r}: it should be "never", "always", or left out'
        )
    return "" if cache == "auto" else cache


def brick_secrets(module: types.ModuleType) -> list[str]:
    """The names its module's brick_secrets lists, such as TWELVEDATA_API_KEY, each once, in order."""
    secrets = module.__dict__.get("brick_secrets")
    if secrets is None:
        return []
    if isinstance(secrets, str) or not isinstance(secrets, (list, tuple)):
        raise Exception(
            "brick_secrets should list the names of the secrets the brick reads, such as ['TWELVEDATA_API_KEY']"
        )
    for name in secrets:
        if not isinstance(name, str) or not SECRET_NAME.match(name):
            raise Exception(
                f"brick_secrets lists {name!r}: a secret's name is letters, digits and _, such as TWELVEDATA_API_KEY"
            )
    return list(dict.fromkeys(secrets))
