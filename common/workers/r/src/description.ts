// An R package's DESCRIPTION, read without R: its fields, and the packages its Depends and
// Imports name, with the versions they require, compared as R's `package_version` compares them.
// It imports nothing, so a browser worker reads a DESCRIPTION as Node does.

/** A DESCRIPTION file's fields, with their continuation lines joined. */
export function readDescription(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let last = '';
  for (const line of text.split(/\r?\n/)) {
    const field = /^([A-Za-z0-9/@._-]+):\s*(.*)$/.exec(line);
    if (field) {
      last = field[1]!;
      fields[last] = field[2].trim();
    } else if (/^\s+\S/.test(line) && last !== '') {
      fields[last] += ` ${line.trim()}`;
    }
  }
  return fields;
}

/** How a requirement compares a version, as a DESCRIPTION writes it. */
type RVersionOperator = '>=' | '>' | '<=' | '<' | '==' | '!=';

/** A package a DESCRIPTION's Depends or Imports names, such as `survival (>= 3.0)`. */
export interface RRequirement {
  name: string;
  /** The version it requires, such as `{ operator: '>=', version: '3.0' }`. Default: any version. */
  version?: { operator: RVersionOperator; version: string };
}

const NAME = /^[A-Za-z][A-Za-z0-9.]*[A-Za-z0-9]$/;
const VERSION = /^[0-9]+([.-][0-9]+)*$/;

/**
 * What a DESCRIPTION's Depends and Imports name, in their order, each package once, with the
 * version it's first named with, and R itself, as Depends names it, such as `R (>= 4.4)`. A
 * version R wouldn't read is taken as any version. Throws for a name R wouldn't take.
 */
export function declaredRequirements(description: Record<string, string>): RRequirement[] {
  const found = new Map<string, RRequirement>();
  for (const entry of [description.Depends, description.Imports].flatMap((field) => (field ?? '').split(','))) {
    const text = entry.trim();
    if (text === '') {
      continue;
    }
    const [, name = text, clause] = /^([^\s(]+)\s*(?:\((.*)\))?$/.exec(text) ?? [];
    if (name !== 'R' && !NAME.test(name)) {
      throw new Error(`${text.replace(/\s*\([^)]*\)/, '')} isn't an R package's name`);
    }
    const [, operator, version] = /^\s*(>=|<=|==|!=|>|<)\s*(\S+)\s*$/.exec(clause ?? '') ?? [];
    if (!found.has(name)) {
      found.set(name, { name, ...(operator !== undefined && VERSION.test(version!) && { version: { operator: operator as RVersionOperator, version: version! } }) });
    }
  }
  return [...found.values()];
}

/**
 * The packages a DESCRIPTION's Depends and Imports name, in their order, without R itself and
 * without their versions, such as `survival (>= 3.0)`. Throws for a name R wouldn't take.
 */
export function declaredPackages(description: Record<string, string>): string[] {
  const names = [description.Depends, description.Imports]
    .flatMap((field) => (field ?? '').split(','))
    .map((entry) => entry.replace(/\([^)]*\)/, '').trim())
    .filter((name) => name !== '' && name !== 'R');
  const bad = names.find((name) => !NAME.test(name));
  if (bad !== undefined) {
    throw new Error(`${bad} isn't an R package's name`);
  }
  return [...new Set(names)];
}

/**
 * Compares two R versions as `package_version` does: their numbers, split at `.` and `-`, one by
 * one, where a version that ends first is the older, so 3.8-12 is newer than 3.8.2 and 4.6 older than 4.6.0.
 * Throws for one that isn't an R version.
 */
export function compareRVersions(a: string, b: string): number {
  const parts = (version: string): number[] => {
    if (!VERSION.test(version)) {
      throw new Error(`${version} isn't an R version`);
    }
    return version.split(/[.-]/).map(Number);
  };
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined || y[i] === undefined) {
      return x[i] === undefined ? -1 : 1;
    }
    if (x[i] !== y[i]) {
      return x[i]! < y[i]! ? -1 : 1;
    }
  }
  return 0;
}

/** Whether `version` meets a requirement's version, such as 3.8-12 `>= 3.0`. Throws for one that isn't an R version. */
export function meetsRVersion(version: string, { operator, version: required }: NonNullable<RRequirement['version']>): boolean {
  const order = compareRVersions(version, required);
  switch (operator) {
    case '>=':
      return order >= 0;
    case '>':
      return order > 0;
    case '<=':
      return order <= 0;
    case '<':
      return order < 0;
    case '==':
      return order === 0;
    case '!=':
      return order !== 0;
  }
}

/** A requirement's version as a DESCRIPTION writes it, such as `>= 3.0`. */
export const rVersionText = ({ operator, version }: NonNullable<RRequirement['version']>): string => `${operator} ${version}`;
