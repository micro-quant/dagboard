// The repo's `.git/config`, read as git reads it: its sections and their keys, with comments,
// quotes and escapes taken out.
//
// The scanner follows git's own config parser. A `#` or `;` outside double quotes starts a comment
// that runs to the end of the line; inside them, both are part of the value. Quotes may open and
// close anywhere in a value and are taken out. A backslash escapes `"`, `\`, `n`, `t` or `b`, and at
// the end of a line continues the value on the next one. Whitespace outside quotes is dropped at a
// value's ends, and inside it each space, tab or carriage return is read as one space.
//
// git refuses a whole config that has a line it can't read, such as a value whose quote never
// closes or that holds an escape it doesn't know. This reader leaves out just that line's key, so a
// value is never read cut short or half-unescaped, and reads on from the next line.

/**
 * The config's sections, by their name as git writes them, such as `remote "origin"`, each with
 * its keys in lower case. A later value of a key replaces an earlier one, as git reads one value.
 */
export function parseConfig(text: string): Map<string, Map<string, string>> {
  // git reads `\r\n` as `\n`, and skips a UTF-8 byte order mark.
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const sections = new Map<string, Map<string, string>>();
  let section: Map<string, string> | undefined;
  let at = 0;
  while (at < src.length) {
    const c = src[at]!;
    if (c === '\n' || SPACE.test(c)) {
      at++;
      continue;
    }
    if (c === '#' || c === ';') {
      at = nextLine(src, at);
      continue;
    }
    if (c === '[') {
      // A header ends at its `]`; a comment or a key may follow it on the same line.
      HEADER.lastIndex = at;
      const header = HEADER.exec(src);
      if (header === null) {
        // Keys after a header that can't be read don't go in the section before it.
        section = undefined;
        at = nextLine(src, at);
        continue;
      }
      const name = header[2] === undefined ? header[1]!.toLowerCase() : `${header[1]!.toLowerCase()} "${header[2].replace(/\\(.)/g, '$1')}"`;
      section = sections.get(name) ?? new Map();
      sections.set(name, section);
      at = HEADER.lastIndex;
      continue;
    }
    KEY.lastIndex = at;
    const key = KEY.exec(src);
    if (key === null) {
      at = nextLine(src, at);
      continue;
    }
    at = KEY.lastIndex;
    if (src[at] !== '=') {
      // A key with no `=` is a boolean, which this reader leaves out; anything else is a line git
      // can't read.
      at = nextLine(src, at);
      continue;
    }
    const { value, end } = readValue(src, at + 1);
    at = end;
    if (value !== undefined && section !== undefined) {
      section.set(key[1]!.toLowerCase(), value);
    }
  }
  return sections;
}

// git's whitespace: a newline ends a line, so the scanners check for it first.
const SPACE = /[ \t\r]/;
const HEADER = /\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\\n]|\\[^\n])*)")?\s*\]/y;
const KEY = /([A-Za-z][A-Za-z0-9-]*)[ \t]*/y;
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', n: '\n', t: '\t', b: '\b' };

// The index just past the line `at` is in
const nextLine = (src: string, at: number): number => {
  const newline = src.indexOf('\n', at);
  return newline === -1 ? src.length : newline + 1;
};

// The value that starts at `at`, just past its `=`, and the index past the line it ends on. The
// value is undefined when git can't read it: a quote that doesn't close by the line's end, or an
// escape git doesn't know.
function readValue(src: string, at: number): { value?: string; end: number } {
  let value = '';
  let quoted = false;
  let comment = false;
  // The value's length before the unquoted whitespace it ends in, if it ends in any
  let trimmed: number | undefined;
  while (at < src.length && src[at] !== '\n') {
    const c = src[at++]!;
    if (comment) {
      continue;
    }
    if (!quoted && SPACE.test(c)) {
      trimmed ??= value.length;
      if (value !== '') {
        value += ' ';
      }
      continue;
    }
    if (!quoted && (c === '#' || c === ';')) {
      comment = true;
      continue;
    }
    trimmed = undefined;
    if (c === '\\') {
      // A backslash before the line's end, or the file's, continues the value on the next line.
      const next = src[at++];
      if (next === undefined || next === '\n') {
        continue;
      }
      const escaped = ESCAPES[next];
      if (escaped === undefined) {
        return { end: nextLine(src, at - 1) };
      }
      value += escaped;
      continue;
    }
    if (c === '"') {
      quoted = !quoted;
      continue;
    }
    value += c;
  }
  const end = Math.min(at + 1, src.length);
  if (quoted) {
    return { end };
  }
  return { value: trimmed === undefined ? value : value.slice(0, trimmed), end };
}
