// The TOML that the workspace's `pyproject.toml` needs read: tables, and keys with strings and
// lists of strings, which may run over several lines. Anything else is skipped.

// A TOML table's keys with string values, or lists of strings, as far as the file is read
export function tomlTable(text: string, name: string): Map<string, string | string[]> {
  const found = new Map<string, string | string[]>();
  const lines = text.split(/\r?\n/);
  let table = '';
  for (let i = 0; i < lines.length; i++) {
    const header = tableHeader(lines[i]!);
    if (header !== undefined) {
      table = header;
      continue;
    }
    const entry = keyValue(lines[i]!);
    if (table !== name || entry === undefined) {
      continue;
    }
    let source = entry.value;
    // A list can run over several lines
    while (source.trimStart().startsWith('[') && !listEnds(source) && i + 1 < lines.length) {
      source += `\n${lines[++i]}`;
    }
    const { value } = tomlValue(source);
    if (value !== undefined) {
      found.set(entry.key, value);
    }
  }
  return found;
}

// A table's name, its parts joined by dots, or an array of tables', which never names a table read
// here. A part may be quoted, as `[tool."bricks"]`, and one that isn't a bare key stays quoted, so
// `["tool.bricks"]` isn't `[tool.bricks]`.
export function tableHeader(line: string): string | undefined {
  if (/^\s*\[\[/.test(line)) {
    return `[[${line.trim()}]]`;
  }
  let i = /^\s*\[/.exec(line)?.[0].length;
  if (i === undefined) {
    return undefined;
  }
  const parts: string[] = [];
  for (;;) {
    i += /^\s*/.exec(line.slice(i))![0].length;
    const bare = BARE_KEY.exec(line.slice(i))?.[0];
    const quoted = bare === undefined && (line[i] === '"' || line[i] === "'") ? tomlValue(line.slice(i)) : undefined;
    if (bare !== undefined) {
      parts.push(bare);
      i += bare.length;
    } else if (typeof quoted?.value === 'string') {
      parts.push(BARE_KEY.exec(quoted.value)?.[0] === quoted.value ? quoted.value : JSON.stringify(quoted.value));
      i += quoted.end;
    } else {
      return undefined;
    }
    i += /^\s*/.exec(line.slice(i))![0].length;
    if (line[i++] !== '.') break;
  }
  return line[i - 1] === ']' && /^\s*(#.*)?$/.test(line.slice(i)) ? parts.join('.') : undefined;
}

// A bare key, as a table's name has its parts
const BARE_KEY = /^[A-Za-z0-9_-]+/;

// A key and where its value starts in the line
export function keyValue(line: string): { key: string; at: number; value: string } | undefined {
  const match = /^(\s*)("([^"\\]*)"|'([^']*)'|[A-Za-z0-9_-]+)(\s*=\s*)/.exec(line);
  if (match === null) {
    return undefined;
  }
  const at = match[0].length;
  return { key: match[3] ?? match[4] ?? match[2]!, at, value: line.slice(at) };
}

// Whether a list's text has its closing bracket, outside strings and comments
function listEnds(source: string): boolean {
  let quote: string | undefined;
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quote !== undefined) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#') {
      const end = source.indexOf('\n', i);
      if (end < 0) return false;
      i = end;
    } else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return true;
  }
  return false;
}

// A value at the start of `source`: a string, a list of strings, or undefined for anything else,
// with where it ends. A triple-quoted string is read when it closes on its line, and is
// undefined when it runs over several.
export function tomlValue(source: string): { value: string | string[] | undefined; end: number } {
  const string = (from: number): { value: string; end: number } | undefined => {
    const quote = source[from];
    if (quote === "'") {
      const delimiter = source.startsWith("'''", from) ? "'''" : "'";
      const end = source.indexOf(delimiter, from + delimiter.length);
      return end < 0 || source.slice(from, end).includes('\n')
        ? undefined
        : { value: source.slice(from + delimiter.length, end), end: end + delimiter.length };
    }
    if (quote !== '"') {
      return undefined;
    }
    const delimiter = source.startsWith('"""', from) ? '"""' : '"';
    let value = '';
    for (let i = from + delimiter.length; i < source.length; i++) {
      const c = source[i]!;
      if (source.startsWith(delimiter, i)) return { value, end: i + delimiter.length };
      if (c === '\n') return undefined;
      if (c !== '\\') {
        value += c;
        continue;
      }
      const escape = source[++i];
      const simple: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
      if (escape !== undefined && Object.hasOwn(simple, escape)) {
        value += simple[escape];
      } else if (escape === 'u' || escape === 'U') {
        const digits = source.slice(i + 1, i + 1 + (escape === 'u' ? 4 : 8));
        if (!/^[0-9A-Fa-f]+$/.test(digits)) return undefined;
        value += String.fromCodePoint(parseInt(digits, 16));
        i += digits.length;
      } else {
        return undefined;
      }
    }
    return undefined;
  };
  const start = source.length - source.trimStart().length;
  if (source[start] !== '[') {
    return string(start) ?? { value: undefined, end: start };
  }
  const items: string[] = [];
  let i = start + 1;
  for (;;) {
    const skipped = /^(\s|,|#[^\n]*)*/.exec(source.slice(i))![0].length;
    i += skipped;
    if (source[i] === ']') return { value: items, end: i + 1 };
    const item = string(i);
    if (item === undefined) return { value: undefined, end: i };
    items.push(item.value);
    i = item.end;
  }
}
