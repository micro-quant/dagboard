// The roxygen block above handle(): its doc, and the types its @param and @return tags declare.

import type { JsonObject } from '@bufbuild/protobuf';

import { paramType, parseReturn, splitType } from './types.ts';

/** The roxygen block above line `first` (0-based), without its #' marks, as types.R's roxygen_block. */
export function roxygenBlock(lines: string[], first: number): string[] {
  let i = first - 1;
  while (i >= 0 && /^\s*#'/.test(lines[i])) i--;
  return lines.slice(i + 1, first).map((line) => line.replace(/^\s*#' ?/, ''));
}

interface Tags {
  doc: string;
  params: Map<string, JsonObject | undefined>;
  returns: [string, JsonObject][] | undefined;
}

/** The tags whose text is the doc's, as roxygen's explicit title, description and details. */
const DOC_TAGS = ['title', 'description', 'details'];

/**
 * The block's doc and tags, as types.R's read_roxygen. The doc is the text before the first tag,
 * then each @title, @description and @details, a paragraph each, with their lines' breaks kept.
 */
export function readRoxygen(block: string[]): Tags {
  const doc: string[] = [];
  const tags: string[] = [];
  let inDoc = true;
  for (const line of block) {
    const [, tag, text] = /^\s*@([A-Za-z]+)\s*(.*)$/s.exec(line) ?? [];
    if (tag !== undefined && DOC_TAGS.includes(tag)) {
      // a paragraph of its own, after any text before it
      if (doc.length > 0 && doc[doc.length - 1] !== '') doc.push('');
      if (text !== '') doc.push(text);
      inDoc = true;
    } else if (/^\s*@/.test(line)) {
      tags.push(line);
      inDoc = false;
    } else if (inDoc) {
      doc.push(line);
    } else {
      tags[tags.length - 1] += ` ${line}`;
    }
  }
  const params = new Map<string, JsonObject | undefined>();
  let returns: [string, JsonObject][] | undefined;
  for (const tag of tags) {
    const [, name, rest] = /^\s*@([A-Za-z]+)\s*(.*)$/s.exec(tag) ?? [];
    if (name === 'param') {
      const who = /^\S+/.exec(rest)?.[0];
      if (who === undefined) continue;
      const split = splitType(rest.slice(who.length));
      const type = split === undefined ? undefined : paramType(who, split.text);
      for (const param of who.split(',')) {
        params.set(param, type);
      }
    } else if (name === 'return' || name === 'returns') {
      const split = splitType(rest);
      if (split !== undefined) {
        returns = parseReturn(split.text);
      }
    }
  }
  const text = doc.map((line) => line.trimEnd());
  const kept = text.flatMap((line, i) => (line === '' ? [] : [i]));
  return { doc: kept.length === 0 ? '' : text.slice(kept[0], kept[kept.length - 1] + 1).join('\n'), params, returns };
}
