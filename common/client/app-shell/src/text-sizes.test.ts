// The shell's text grows with the browser's text size, as Mantine's does: a style object's
// numeric fontSize is drawn in px, which a larger default font leaves as it is, so its sizes
// are in rem, through Mantine's rem().
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));

/** The style objects of the shell's sources, each with the source and line it starts at. */
function styleObjects(sources: string[]): { at: string; body: string }[] {
  return sources.flatMap((path) => {
    const lines = readFileSync(`${SRC}${path}`, 'utf8').split('\n');
    return lines.flatMap((line, i) => {
      const inline = /\{[^{}]*\}/.exec(line);
      if (inline) return [{ at: `${path}:${i + 1}`, body: inline[0] }];
      const opens = /^(\s*)\S.*: \{$/.exec(line);
      if (!opens) return [];
      const end = lines.findIndex((other, j) => j > i && other.startsWith(`${opens[1]}}`));
      return [{ at: `${path}:${i + 1}`, body: lines.slice(i + 1, end < 0 ? undefined : end).join('\n') }];
    });
  });
}

function shellSources(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
    (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)
  );
}

test("sizes its style objects' text in rem, so it grows with the browser's text size", () => {
  const sources = shellSources();
  expect(sources.length).toBeGreaterThan(10);
  const inPx = sources.flatMap((path) =>
    readFileSync(`${SRC}${path}`, 'utf8')
      .split('\n')
      .flatMap((line, i) => (/fontSize: *(\d|[\w.]+ *\? *\d)/.test(line) ? [`${path}:${i + 1}: ${line.trim()}`] : []))
  );
  expect(inPx).toEqual([]);
});

test('gives a box whose text is in rem a height in rem too, so the larger text still fits in it', () => {
  const fixed = styleObjects(shellSources())
    .filter(({ body }) => /fontSize: *rem\(/.test(body) && /(^|[\s{,])height: *\d/.test(body))
    .map(({ at }) => at);
  expect(fixed).toEqual([]);
});
