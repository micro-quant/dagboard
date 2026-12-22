// Code with its syntax coloured: a small tokenizer for the languages the site shows, Python, R,
// shell and JSON, enough for short snippets. It renders the same on the server and in the browser.

export type Lang = 'python' | 'r' | 'shell' | 'json';

const KEYWORDS: Record<Lang, readonly string[]> = {
  python: ['import', 'from', 'as', 'def', 'return', 'if', 'elif', 'else', 'for', 'in', 'while', 'with', 'lambda', 'None', 'True', 'False', 'and', 'or', 'not', 'class', 'try', 'except', 'raise', 'pass', 'yield'],
  r: ['function', 'if', 'else', 'for', 'in', 'while', 'return', 'TRUE', 'FALSE', 'NULL', 'library'],
  shell: ['npx', 'claude', 'npm', 'pip'],
  json: ['true', 'false', 'null'],
};

const TYPES = ['float', 'int', 'str', 'bool', 'list', 'dict', 'DataFrame', 'Series', 'numeric', 'integer', 'character', 'logical'];

// One pass over the text: each alternative is a token kind, in priority order
const TOKEN =
  /(?<roxygen>#'[^\n]*)|(?<comment>#[^\n]*)|(?<docstring>"""[\s\S]*?""")|(?<string>"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(?<number>\b\d+(?:\.\d+)?L?\b)|(?<flag>(?<=\s)--?[a-zA-Z][\w-]*)|(?<word>[A-Za-z_][\w.]*)/g;

interface Token {
  text: string;
  cls?: string;
}

/** The text as tokens, each with its colour's class, or none for plain text. */
export function tokenize(text: string, lang: Lang): Token[] {
  const out: Token[] = [];
  let last = 0;
  let prev = '';
  for (const m of text.matchAll(TOKEN)) {
    const index = m.index ?? 0;
    if (index > last) out.push({ text: text.slice(last, index) });
    const g = m.groups ?? {};
    const value = m[0];
    const after = text.slice(index + value.length);
    let cls: string | undefined;
    if (g.roxygen !== undefined) cls = lang === 'r' ? 'tk-doc' : 'tk-c';
    else if (g.comment !== undefined) cls = lang === 'json' ? undefined : 'tk-c';
    else if (g.docstring !== undefined) cls = 'tk-doc';
    else if (g.string !== undefined) cls = lang === 'json' && after.trimStart().startsWith(':') ? 'tk-key' : 'tk-s';
    else if (g.number !== undefined) cls = 'tk-n';
    else if (g.flag !== undefined) cls = lang === 'shell' ? 'tk-flag' : undefined;
    else if (g.word !== undefined) {
      if (KEYWORDS[lang].includes(value)) cls = 'tk-k';
      else if (prev === 'def' || (lang === 'r' && after.trimStart().startsWith('<-'))) cls = 'tk-f';
      else if (TYPES.includes(value.split('.').at(-1) ?? '')) cls = 'tk-t';
      else if (after.startsWith('(')) cls = 'tk-call';
      prev = value;
    }
    out.push(cls ? { text: value, cls } : { text: value });
    last = index + value.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** The tokens split into lines, a token that spans lines (a docstring) split with them. */
function lines(tokens: Token[]): Token[][] {
  const out: Token[][] = [[]];
  for (const token of tokens) {
    token.text.split('\n').forEach((part, i) => {
      if (i > 0) out.push([]);
      if (part) out[out.length - 1]!.push({ ...token, text: part });
    });
  }
  return out;
}

const render = (tokens: Token[]) =>
  tokens.map((t, i) =>
    t.cls ? (
      <span key={i} className={t.cls}>
        {t.text}
      </span>
    ) : (
      t.text
    ),
  );

interface CodeProps {
  text: string;
  lang: Lang;
  className?: string;
  /** Number the lines. */
  lines?: boolean;
}

export function Code({ text, lang, className, lines: numbered }: CodeProps) {
  return (
    <pre className={`code${numbered ? ' code--lines' : ''}${className ? ` ${className}` : ''}`} data-lang={lang} tabIndex={0}>
      <code>
        {numbered
          ? lines(tokenize(text, lang)).map((line, i) => (
              <span className="code__line" key={i}>
                {render(line)}
                {'\n'}
              </span>
            ))
          : render(tokenize(text, lang))}
      </code>
    </pre>
  );
}
