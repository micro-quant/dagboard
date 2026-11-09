// A widget file's findings, and the hosts the URLs in it name, read as bridge_core.scan reads them

import type { ScanFinding, ScanRule } from '@microquant/contracts/code-review';

export const REFUSED = "the widget's frame doesn't allow it";
const URL = /^(?:https?|wss?|ftps?):\/\/(?:[^/?#@]*@)?(\[[0-9a-f:.]*\]|[^/?#:@\s]*)(?=[:/?#]|$)/i;
const HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)$/i;

export interface Found {
  findings: ScanFinding[];
  /** The text literals, whose URLs the file names. */
  literals: string[];
}

export function finding(rule: ScanRule, name: string | null, line: number | null, column: number | null, message: string, hosts: string[] = []): ScanFinding {
  return { rule, name, line, column, message, hosts: sorted(hosts) };
}

/**
 * The host a URL names at the start of `text`, in lower case, as bridge_core.scan reads one. When
 * `whole` is false, the text may go on, so a host that reaches its end may be cut short and isn't one.
 */
export function hostOf(text: string, whole: boolean): string | undefined {
  const match = URL.exec(text);
  const host = match?.[1]?.toLowerCase();
  if (host === undefined || host === '' || !HOST.test(host) || (match![0].length === text.length && !whole)) {
    return undefined;
  }
  return host;
}

export const sorted = (values: string[]): string[] => [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

// A URL for a message, cut to 80 characters
export const quoted = (text: string): string => JSON.stringify(text.length <= 80 ? text : `${text.slice(0, 79)}…`);
