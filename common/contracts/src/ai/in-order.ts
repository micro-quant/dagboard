// The files of ai/ in the order ai/index.json lists them: the operations, the instruction sections
// and the features' parts are each imported by name, and their index gives their order.

/**
 * The entries named in order, from the files loaded by name.
 * @param names the names in order, from ai/index.json
 * @param files the loaded files
 * @param key the field that names an entry
 */
export function inOrder<T>(names: readonly string[], files: unknown[], key: 'name' | 'id'): T[] {
  const byName = new Map(files.map((f) => [(f as Record<string, string>)[key], f as T]));
  return names.map((name) => {
    const file = byName.get(name);
    if (!file) throw new Error(`ai/index.json lists ${name}, which isn't loaded`);
    return file;
  });
}
