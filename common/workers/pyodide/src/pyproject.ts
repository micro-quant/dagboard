// What the brick libraries' runner needs from a library's pyproject.toml: the dependencies
// in its [project] table, and which of them Pyodide installs, by their environment markers
// (PEP 508). It reads only that array, so it needs no TOML parser.

/** The values of the environment markers in Pyodide 314.0.7, for the markers a library may use. */
const PYODIDE_MARKERS: Record<string, string> = {
  sys_platform: 'emscripten',
  platform_system: 'Emscripten',
  platform_machine: 'wasm32',
  os_name: 'posix',
  implementation_name: 'cpython',
  platform_python_implementation: 'CPython',
};

/** The strings of the `dependencies` array in pyproject.toml's [project] table. */
export function projectDependencies(pyproject: string): string[] {
  const table = /^\[project\][ \t]*(?:#.*)?$/m.exec(pyproject);
  if (!table) {
    return [];
  }
  const rest = pyproject.slice(table.index + table[0].length);
  const end = /^\[/m.exec(rest)?.index ?? rest.length;
  const key = /^dependencies[ \t]*=[ \t]*\[/m.exec(rest.slice(0, end));
  if (!key) {
    return [];
  }
  const found: string[] = [];
  let i = key.index + key[0].length;
  while (i < rest.length) {
    const c = rest[i];
    if (c === ']') {
      return found;
    } else if (/[\s,]/.test(c)) {
      i += 1;
    } else if (c === '#') {
      i = rest.indexOf('\n', i) < 0 ? rest.length : rest.indexOf('\n', i);
    } else if (c === '"' || c === "'") {
      // a basic or literal string on one line, which is how dependencies are written
      const close = rest.indexOf(c, i + 1);
      const value = rest.slice(i + 1, close);
      if (close < 0 || value.includes('\n') || (c === '"' && value.includes('\\'))) {
        throw new Error(`pyproject.toml's dependencies hold a string the runner can't read: ${rest.slice(i, i + 40)}`);
      }
      found.push(value);
      i = close + 1;
    } else {
      throw new Error(`pyproject.toml's dependencies should be an array of strings, at: ${rest.slice(i, i + 40)}`);
    }
  }
  throw new Error("pyproject.toml's dependencies array has no end");
}

/** A requirement's name, normalized (PEP 503), and its marker, if any. */
export function parseRequirement(requirement: string): { name: string; marker?: string } {
  const name = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(requirement)?.[1];
  if (!name) {
    throw new Error(`Not a requirement: ${requirement}`);
  }
  const semicolon = requirement.indexOf(';');
  const marker = semicolon < 0 ? undefined : requirement.slice(semicolon + 1).trim();
  return { name: name.replace(/[-_.]+/g, '-').toLowerCase(), marker };
}

/**
 * Whether `marker` holds in Pyodide. It reads comparisons of the markers in PYODIDE_MARKERS with
 * == and !=, joined by `and`, `or` and parentheses, and fails on anything else rather than guess.
 */
export function holdsInPyodide(marker: string): boolean {
  const tokens = marker.match(/\(|\)|==|!=|[<>~=!]=?|'[^']*'|"[^"]*"|[A-Za-z_.][A-Za-z0-9_.]*/g) ?? [];
  if (tokens.join('').replace(/\s/g, '') !== marker.replace(/\s/g, '')) {
    throw new Error(`The runner can't read the marker: ${marker}`);
  }
  let at = 0;
  const fail = (): never => {
    throw new Error(`The runner can't evaluate the marker: ${marker}`);
  };
  const value = (token: string | undefined): string => {
    if (token === undefined) {
      return fail();
    }
    if (/^['"]/.test(token)) {
      return token.slice(1, -1);
    }
    return PYODIDE_MARKERS[token] ?? fail();
  };
  const comparison = (): boolean => {
    if (tokens[at] === '(') {
      at += 1;
      const result = or();
      if (tokens[at++] !== ')') {
        fail();
      }
      return result;
    }
    const left = value(tokens[at++]);
    const op = tokens[at++];
    const right = value(tokens[at++]);
    if (op === '==') {
      return left === right;
    }
    if (op === '!=') {
      return left !== right;
    }
    return fail();
  };
  const and = (): boolean => {
    let result = comparison();
    while (tokens[at] === 'and') {
      at += 1;
      result = comparison() && result;
    }
    return result;
  };
  const or = (): boolean => {
    let result = and();
    while (tokens[at] === 'or') {
      at += 1;
      result = and() || result;
    }
    return result;
  };
  const result = or();
  if (at !== tokens.length) {
    fail();
  }
  return result;
}

/** The normalized names of the dependencies in `pyproject` that Pyodide installs. */
export function pyodideDependencies(pyproject: string): string[] {
  return projectDependencies(pyproject)
    .map(parseRequirement)
    .filter(({ marker }) => marker === undefined || holdsInPyodide(marker))
    .map(({ name }) => name);
}
