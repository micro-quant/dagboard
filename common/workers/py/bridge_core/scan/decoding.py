"""How the scan reads literals that hide code: their value through base64, hex, zlib and the other
decoders, as code handed to exec would get it, and the long literals that hold encoded data."""

from __future__ import annotations

import ast
import base64
import binascii
import codecs
import re
import zlib

# The shortest text literal read as encoded data, in characters, and the shortest bytes literal
# whose header is checked
LONG_LITERAL = 256
SHORT_BINARY = 32
# The most a literal decodes to
MAX_DECODED = 1024 * 1024

# What literals decode through, for code handed to exec, each with its name for the user
DECODERS = {
    "base64.b64decode": (base64.b64decode, "base64"),
    "base64.standard_b64decode": (base64.standard_b64decode, "base64"),
    "base64.urlsafe_b64decode": (base64.urlsafe_b64decode, "base64"),
    "base64.decodebytes": (base64.decodebytes, "base64"),
    "binascii.a2b_base64": (binascii.a2b_base64, "base64"),
    "base64.b32decode": (base64.b32decode, "base32"),
    "base64.b85decode": (base64.b85decode, "base85"),
    "base64.a85decode": (base64.a85decode, "ascii85"),
    "base64.b16decode": (base64.b16decode, "hex"),
    "binascii.unhexlify": (binascii.unhexlify, "hex"),
    "binascii.a2b_hex": (binascii.a2b_hex, "hex"),
    "bytes.fromhex": (bytes.fromhex, "hex"),
    "zlib.decompress": (lambda data: inflate(data, zlib.MAX_WBITS), "zlib"),
    "gzip.decompress": (lambda data: inflate(data, 16 + zlib.MAX_WBITS), "gzip"),
}
# codecs.decode's codecs, by name: what each decodes, and its name for the user
CODECS = {
    **dict.fromkeys(("rot13", "rot_13"), (lambda text: codecs.decode(text, "rot13"), "rot13", str)),
    **dict.fromkeys(("base64", "base_64", "base64_codec"), (base64.decodebytes, "base64", bytes)),
    **dict.fromkeys(("hex", "hex_codec"), (bytes.fromhex, "hex", str)),
    **dict.fromkeys(("zlib", "zip", "zlib_codec"), (lambda data: inflate(data, zlib.MAX_WBITS), "zlib", bytes)),
}
TEXT_ENCODINGS = {"utf-8", "utf8", "utf_8", "ascii", "latin-1", "latin1", "iso-8859-1"}
# The first bytes of data that's compressed or marshalled
BINARY_HEADERS = (
    (b"\x1f\x8b", "gzip"),
    (b"BZh", "bz2"),
    (b"\xfd7zXZ\x00", "lzma"),
    (b"\xe3", "marshal"),
)
BASE64 = re.compile(r"[A-Za-z0-9+/_-]+={0,2}")
HEX = re.compile(r"(?:[0-9a-fA-F]{2})+")


class DecodingMixin:
    """Code's reading of literals: their decoded value, for check_exec and the names' text, and the
    finding for one that holds encoded data. It reads constants with NamesMixin's literal."""

    def decode(self, node: ast.AST | None, depth: int = 0) -> tuple[str | bytes, list[str]] | None:
        """A literal's value through the decoders, as (str or bytes, the decoders' names for the
        user), or None for anything else."""
        value = self.literal(node)
        if value is not None:
            return value, []
        if depth > 20:
            return None
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            left, right = self.decode(node.left, depth + 1), self.decode(node.right, depth + 1)
            if left and right and type(left[0]) is type(right[0]):
                return left[0] + right[0], left[1] + right[1]
            return None
        if isinstance(node, ast.Subscript) and isinstance(node.slice, ast.Slice):
            inner, part = self.decode(node.value, depth + 1), node.slice
            step = self.literal_int(part.step)
            if inner and part.lower is None and part.upper is None and step == -1:
                return inner[0][::-1], [*inner[1], "reversal"]
            return None
        if not isinstance(node, ast.Call) or any(isinstance(a, ast.Starred) for a in node.args):
            return None
        func, name = node.func, self.dotted(node.func)
        if isinstance(func, ast.Attribute) and func.attr == "join" and len(node.args) == 1:
            return self.decode_join(node, depth)
        if isinstance(func, ast.Attribute) and func.attr in ("decode", "encode") and name != "codecs.decode":
            return self.decode_text(node, depth)
        return self.decode_call(node, name, depth)

    def decode_join(self, node: ast.Call, depth: int) -> tuple[str | bytes, list[str]] | None:
        """A literal's join of literals, as in `"".join([...])`, or None."""
        func = node.func
        joiner = self.literal(func.value)
        parts = node.args[0].elts if isinstance(node.args[0], (ast.List, ast.Tuple)) else None
        decoded = [self.decode(p, depth + 1) for p in parts or ()]
        if joiner is None or parts is None or not all(d and type(d[0]) is type(joiner) for d in decoded):
            return None
        return joiner.join(d[0] for d in decoded), [*(s for d in decoded for s in d[1]), "joining"]

    def decode_text(self, node: ast.Call, depth: int) -> tuple[str | bytes, list[str]] | None:
        """A literal's str.encode or bytes.decode, in one of TEXT_ENCODINGS, or None."""
        func = node.func
        inner = self.decode(func.value, depth + 1)
        encoding = self.literal(node.args[0]) if node.args else "utf-8"
        wanted = bytes if func.attr == "decode" else str
        if not inner or not isinstance(inner[0], wanted) or not isinstance(encoding, str) or encoding.lower() not in TEXT_ENCODINGS:
            return None
        try:
            return getattr(inner[0], func.attr)(encoding), inner[1]
        except UnicodeError:
            return None

    def decode_call(self, node: ast.Call, name: str | None, depth: int) -> tuple[str | bytes, list[str]] | None:
        """A literal through one of DECODERS, or through codecs.decode with a text encoding or one
        of CODECS, or None."""
        if not node.args or (name not in DECODERS and name != "codecs.decode"):
            return None
        inner = self.decode(node.args[0], depth + 1)
        if not inner:
            return None
        data, steps = inner
        if name in DECODERS:
            decoder, kind = DECODERS[name]
            wanted = str if name == "bytes.fromhex" else bytes
        else:
            encoding = self.literal(node.args[1]) if len(node.args) > 1 else "utf-8"
            encoding = encoding.lower() if isinstance(encoding, str) else None
            if encoding in TEXT_ENCODINGS and isinstance(data, bytes):
                decoder, kind, wanted = (lambda b: b.decode(encoding)), None, bytes
            elif encoding in CODECS:
                decoder, kind, wanted = CODECS[encoding]
            else:
                return None
        try:
            if not isinstance(data, wanted):
                data = data.encode("ascii") if wanted is bytes else data.decode("ascii")
            result = decoder(data)
        except (ValueError, TypeError, binascii.Error, zlib.error, UnicodeError):
            return None
        if result is None or len(result) > MAX_DECODED:
            return None
        return result, [*steps, kind] if kind else steps

    @staticmethod
    def literal_int(node: ast.AST | None) -> int | None:
        """An int literal's value, negative ones too, or None."""
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub) and isinstance(node.operand, ast.Constant):
            return -node.operand.value if type(node.operand.value) is int else None
        return node.value if isinstance(node, ast.Constant) and type(node.value) is int else None

    def check_literal(self, node: ast.Constant) -> None:
        """A literal that holds encoded data, which can hide code: bytes with a compressed or
        marshalled header, or a long base64 or hex text."""
        value = node.value
        if isinstance(value, bytes) and len(value) >= SHORT_BINARY:
            kind = next((kind for header, kind in BINARY_HEADERS if value.startswith(header)), None) or ("zlib" if is_zlib(value) else None)
            if kind:
                self.add("dynamic-code", kind, node, f"Holds {len(value)} bytes of {kind} data, which can hide code")
                return
        if isinstance(value, bytes):
            try:
                value = value.decode("ascii")
            except UnicodeDecodeError:
                return
        if not isinstance(value, str) or len(value) < LONG_LITERAL:
            return
        packed = "".join(value.split())
        if len(packed) < LONG_LITERAL:
            return
        if HEX.fullmatch(packed):
            kind = "hex"
        elif BASE64.fullmatch(packed) and all(any(test(c) for c in packed) for test in (str.isdigit, str.isupper, str.islower)):
            kind = "base64"
        else:
            return
        self.add("dynamic-code", kind, node, f"Holds a {kind} literal of {len(packed)} characters, which can hide code or data")


def is_zlib(data: bytes) -> bool:
    """Whether bytes start with a zlib header."""
    return len(data) >= 2 and data[0] == 0x78 and data[1] in (0x01, 0x5E, 0x9C, 0xDA) and (data[0] * 256 + data[1]) % 31 == 0


def inflate(data: object, wbits: int) -> bytes | None:
    """Decompressed zlib or gzip data, or None when it's more than MAX_DECODED."""
    if not isinstance(data, bytes):
        return None
    inflater = zlib.decompressobj(wbits)
    result = inflater.decompress(data, MAX_DECODED)
    return None if inflater.unconsumed_tail else result
