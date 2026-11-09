// The R that a brick's types and defaults are written in, read without R: names, calls, strings
// and numbers, and the error that says a brick's code is more than this reader reads.

/** A brick's code that this reader can't describe as describe() would. */
export class UnreadableBrick extends Error {
  override name = 'UnreadableBrick';
}

// An R expression of a type, or of a default: a name, a call, a string or a number
export type Expr =
  | { kind: 'name'; name: string }
  | { kind: 'call'; head: string; args: { name?: string; value: Expr }[] }
  | { kind: 'string'; value: string }
  | { kind: 'number'; text: string };

// The tokens of the R that types and literals are made of
function tokens(text: string): string[] {
  const out: string[] = [];
  const re = /\s*(?:("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')|((?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)L?)|([A-Za-z.][A-Za-z0-9._]*|`[^`]+`)|(.))/y;
  let match: RegExpExecArray | null;
  while (re.lastIndex < text.length && (match = re.exec(text)) !== null) {
    if (match[0].trim() === '') break;
    out.push(match[1] ?? match[2] ?? match[3] ?? match[4]);
  }
  return out;
}

// The characters R's single-character escapes stand for
const ESCAPES: Record<string, string> = {
  a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
  '\\': '\\', "'": "'", '"': '"', '`': '`', ' ': ' ', '\n': '\n',
};

// One escape as R's parser reads it: a single character, up to three octal digits, \x and up to
// two hex digits, \u and up to four, or \U and up to eight, the last two also in braces. R refuses a
// nul, an escape it doesn't know, and a string that mixes \u or \U with octal or hex escapes; the
// reader refuses too a code past ASCII in octal or hex, which R keeps as a byte of the native
// encoding rather than as a character.
const ESCAPE = /\\(?:([0-7]{1,3})|x([0-9a-fA-F]{1,2})|u\{([0-9a-fA-F]{1,4})\}|u([0-9a-fA-F]{1,4})|U\{([0-9a-fA-F]{1,8})\}|U([0-9a-fA-F]{1,8})|([\s\S]))/g;

function unquote(token: string): string {
  const unreadable = (why: string): never => {
    throw new UnreadableBrick(`the string ${token} ${why}, which R refuses or keeps as bytes`);
  };
  let bytes = false;
  let unicode = false;
  const text = token.slice(1, -1).replace(ESCAPE, (escape, octal?: string, hex?: string, ...rest: (string | undefined)[]) => {
    const [ubrace, u, bigBrace, big, single] = rest;
    if (single !== undefined) {
      return ESCAPES[single] ?? unreadable(`has the escape ${escape}`);
    }
    const byte = octal ?? hex;
    const code = byte !== undefined ? Number.parseInt(byte, octal !== undefined ? 8 : 16) : Number.parseInt((ubrace ?? u ?? bigBrace ?? big)!, 16);
    if (byte !== undefined) bytes = true;
    else unicode = true;
    if (code === 0 || (byte !== undefined && code > 0x7f) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      unreadable(`has the escape ${escape}`);
    }
    return String.fromCodePoint(code);
  });
  if (bytes && unicode) unreadable('mixes \\u or \\U with octal or hex escapes');
  return text;
}

// Parses one expression of names, calls, strings and numbers, or throws
export function parse(text: string): Expr {
  const toks = tokens(text);
  let i = 0;
  const fail = (): never => {
    throw new UnreadableBrick(`can't read ${text}`);
  };
  const expr = (): Expr => {
    const token = toks[i++] ?? fail();
    if (token === '-') {
      const value = expr();
      // -Inf, as literal() reads it, is the one negated name a default may be
      if (value.kind === 'name' && value.name === 'Inf') return { kind: 'number', text: '-Inf' };
      return value.kind === 'number' ? { kind: 'number', text: `-${value.text}` } : fail();
    }
    if (/^["']/.test(token)) return { kind: 'string', value: unquote(token) };
    if (/^(?:\d|\.\d)/.test(token)) return { kind: 'number', text: token };
    if (!/^[A-Za-z.`]/.test(token)) fail();
    const name = token.startsWith('`') ? token.slice(1, -1) : token;
    if (toks[i] !== '(') return { kind: 'name', name };
    i++;
    const args: { name?: string; value: Expr }[] = [];
    while (toks[i] !== ')') {
      if (args.length > 0) {
        if (toks[i++] !== ',') fail();
      }
      if (/^[A-Za-z.]/.test(toks[i] ?? '') && toks[i + 1] === '=' && toks[i + 2] !== '=') {
        const argName = toks[i];
        i += 2;
        args.push({ name: argName, value: expr() });
      } else {
        args.push({ value: expr() });
      }
    }
    i++;
    return { kind: 'call', head: name, args };
  };
  const out = expr();
  if (i !== toks.length) fail();
  return out;
}

// What R's deparse1 gives for a type expression, which types.R's errors quote
export const deparse = (e: Expr): string =>
  e.kind === 'name' ? e.name : e.kind === 'string' ? JSON.stringify(e.value) : e.kind === 'number' ? e.text
    : `${e.head}(${e.args.map(({ name, value }) => (name ? `${name} = ${deparse(value)}` : deparse(value))).join(', ')})`;
