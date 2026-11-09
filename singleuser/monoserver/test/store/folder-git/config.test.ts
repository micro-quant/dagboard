// The repo's config, read as git reads it: sections and subsections by the names git writes,
// keys in lower case, comments, quotes and escapes taken out, and a key's last value.

import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../../src/store/folder/git/config.ts';

const plain = (sections: Map<string, Map<string, string>>) => Object.fromEntries([...sections].map(([name, keys]) => [name, Object.fromEntries(keys)]));

describe("the folder's git config", () => {
  it('reads sections, subsections and their keys, as git writes them', () => {
    const text = [
      '[core]',
      '\trepositoryformatversion = 0',
      '\tbare = false',
      '[remote "origin"]',
      '\turl = git@github.com:ada/dagboards.git',
      '\tfetch = +refs/heads/*:refs/remotes/origin/*',
      '[branch "feat/x"]',
      '\tremote = origin',
      '\tmerge = refs/heads/feat/x',
    ].join('\n');
    expect(plain(parseConfig(text))).toEqual({
      core: { repositoryformatversion: '0', bare: 'false' },
      'remote "origin"': { url: 'git@github.com:ada/dagboards.git', fetch: '+refs/heads/*:refs/remotes/origin/*' },
      'branch "feat/x"': { remote: 'origin', merge: 'refs/heads/feat/x' },
    });
  });

  it("folds the section's and keys' case, but not a subsection's", () => {
    expect(plain(parseConfig('[Remote "Up"]\n  URL = a\n[DAGBOARD]\nHistory = true\n'))).toEqual({
      'remote "Up"': { url: 'a' },
      dagboard: { history: 'true' },
    });
  });

  it('takes out comments, quotes and escapes', () => {
    const text = [
      '# a comment',
      '; another',
      '[branch "we\\"ird"]  # after a header',
      '\tremote = up ; after a value',
      '\tmerge = "refs/heads/a b"',
      '\tdescription = say \\"hi\\"',
    ].join('\r\n');
    expect(plain(parseConfig(text))).toEqual({
      'branch "we"ird"': { remote: 'up', merge: 'refs/heads/a b', description: 'say "hi"' },
    });
  });

  // Each value as `git config --file <file> --get s.url` reads it from `[s]` and the line given.
  it.each([
    ['a quoted URL keeps " #" and " ;"', '\turl = "https://example.com/a;b #c.git"', 'https://example.com/a;b #c.git'],
    ['a comment after a quoted value', '\turl = "https://example.com/a;b #c.git" # after', 'https://example.com/a;b #c.git'],
    ['a ";" comment after a quoted value', '\turl = "https://example.com/a;b #c.git" ; after', 'https://example.com/a;b #c.git'],
    ['"#" outside quotes, after a space', '\turl = https://example.com/a #b', 'https://example.com/a'],
    ['"#" outside quotes, with no space before it', '\turl = https://example.com/a#b', 'https://example.com/a'],
    ['";" outside quotes, with no space before it', '\turl = https://example.com/a;b', 'https://example.com/a'],
    ['quotes in the middle of a value', '\turl = a"b c"d', 'ab cd'],
    ['quotes around parts of a value', '\turl = "x"y"z"', 'xyz'],
    ['escaped quotes and backslashes in quotes', '\turl = "a\\"b\\\\c"', 'a"b\\c'],
    ['escaped tab, newline and backspace', '\turl = "a\\tb\\nc\\bd"', 'a\tb\nc\bd'],
    ['an escape outside quotes', '\turl = a\\tb', 'a\tb'],
    ['whitespace at the ends of a value, outside and inside quotes', '\turl =    "  padded  "   ', '  padded  '],
    ['whitespace inside an unquoted value, each read as a space', '\turl = a  b\tc   ', 'a  b c'],
    ['a backslash at the end of a line', '\turl = a\\\n  b # c', 'a  b'],
    ['a backslash at the end of a line, in quotes', '\turl = "a \\\n b"', 'a  b'],
    ['a backslash at the end of the file', '\turl = a\\', 'a'],
    ['an empty value', '\turl = ', ''],
    ['an empty quoted value', '\turl = ""', ''],
    ['no spaces around "="', '\turl=x;y', 'x'],
    ['a key on its header\'s line', ' url = x', 'x'],
  ])('reads %s as git does', (_case, line, value) => {
    expect(parseConfig(`[s]${line.startsWith(' ') ? '' : '\n'}${line}`).get('s')?.get('url')).toBe(value);
  });

  it('reads a subsection holding "#" and ";"', () => {
    expect(plain(parseConfig('[remote "a #b;c"]\n\turl = x\n'))).toEqual({ 'remote "a #b;c"': { url: 'x' } });
  });

  it("leaves out a value git can't read, and reads on from the next line", () => {
    const text = [
      '[s]',
      '\turl = kept',
      '\turl = "unterminated',
      '\tescape = "a\\qb"',
      '\tnext = 2',
    ].join('\n');
    expect(plain(parseConfig(text))).toEqual({ s: { url: 'kept', next: '2' } });
  });

  it("keeps a key's last value, and a section's keys across its headers", () => {
    expect(plain(parseConfig('[core]\na = 1\n[user]\nname = x\n[core]\na = 2\nb = 3\n'))).toEqual({
      core: { a: '2', b: '3' },
      user: { name: 'x' },
    });
  });

  it('leaves out keys before any section, and lines that are neither', () => {
    expect(plain(parseConfig('orphan = 1\n[core]\n=nothing\n9key = x\nnot a pair\n'))).toEqual({ core: {} });
    expect(parseConfig('')).toEqual(new Map());
  });
});
