// handle()'s formals, read from its code: each name and its default's text.

import { UnreadableBrick } from './expr.ts';

// The text inside handle()'s parentheses, from the one after `start`
export function formalsText(code: string, start: number): string {
  let depth = 1;
  let quote = '';
  for (let i = start; i < code.length; i++) {
    const c = code[i];
    if (quote !== '') {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#') {
      i = code.indexOf('\n', i) === -1 ? code.length : code.indexOf('\n', i);
    } else if ('([{'.includes(c)) {
      depth++;
    } else if (')]}'.includes(c) && --depth === 0) {
      return code.slice(start, i);
    }
  }
  throw new UnreadableBrick("handle()'s parentheses don't close");
}

// The formals, split at the commas between them, without their comments: each name and its
// default's text. A # inside a string is the string's, as R reads it.
export function formals(text: string): { name: string; defaultText?: string }[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let part = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote !== '') {
      if (c === '\\') {
        part += c + (text[i + 1] ?? '');
        i++;
        continue;
      }
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? text.length : end - 1;
      continue;
    } else if ('([{'.includes(c)) {
      depth++;
    } else if (')]}'.includes(c)) {
      depth--;
    } else if (c === ',' && depth === 0) {
      parts.push(part);
      part = '';
      continue;
    }
    part += c;
  }
  parts.push(part);
  return parts.map((part) => part.trim()).filter((part) => part !== '').map((part) => {
    const [, name, defaultText] = /^`?([A-Za-z.][A-Za-z0-9._]*|\.\.\.)`?\s*(?:=\s*([\s\S]*))?$/.exec(part) ?? [];
    if (name === undefined) {
      throw new UnreadableBrick(`can't read handle()'s formal ${part}`);
    }
    return { name, ...(defaultText !== undefined && { defaultText }) };
  });
}
