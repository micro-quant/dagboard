// What a script's nodes are checked for: the globals that run text as code or reach other hosts,
// navigating the frame, and literals of encoded data

import type { ScanRule } from '@microquant/contracts/code-review';

import { REFUSED, hostOf } from './findings.ts';
import { type Node, firstArgument, isText, prefixOf } from './syntax.ts';

// The shortest literal read as encoded data, in characters, as bridge_core.scan's
const LONG_LITERAL = 256;

// The globals that reach other hosts, and those of them the frame's policy doesn't cover (frame-document.ts)
const NETWORK = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport']);
const UNBLOCKED = new Set(['RTCPeerConnection', 'webkitRTCPeerConnection']);
const TIMERS = new Set(['setTimeout', 'setInterval']);
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;
const HEX = /^(?:[0-9a-fA-F]{2})+$/;

export type Add = (rule: ScanRule, name: string, node: Node, message: string, hosts?: string[]) => void;

// A use of a global, as a name or a property of the frame's global object
export function checkGlobal(name: string, node: Node, callee: Node | undefined, add: Add): void {
  const verb = callee === undefined ? 'Uses' : 'Calls';
  const args = (callee?.arguments ?? []) as Node[];
  if (NETWORK.has(name)) {
    add('network', name, node, contacts(`${verb} ${name}`, firstArgument(callee)), hostsOf(firstArgument(callee)));
  } else if (UNBLOCKED.has(name)) {
    add('network', name, node, `${verb} ${name}, which can reach other hosts: the widget's frame doesn't stop it`);
  } else if (name === 'eval') {
    add('dynamic-code', name, node, `${verb} eval, which runs text as code: the widget's frame refuses it`);
  } else if (name === 'Function' && callee !== undefined) {
    add('dynamic-code', name, node, "Makes a function from text with Function, which runs it as code: the widget's frame refuses it");
  } else if (TIMERS.has(name) && args.length > 0 && isText(args[0]!)) {
    add('dynamic-code', name, node, `Gives ${name} text, which it runs as code: the widget's frame refuses it`);
  }
}

// What a use of something that reaches other hosts contacts, by the URL `target` gives, as
// bridge_core.scan says it
export function contacts(what: string, target: Node | undefined): string {
  const hosts = hostsOf(target);
  if (hosts.length > 0) {
    return `${what}, which contacts ${hosts.join(', ')}: ${REFUSED}`;
  }
  if (target === undefined || prefixOf(target) !== undefined) {
    return `${what}, which reaches other hosts: ${REFUSED}`;
  }
  return `${what} on a host the scan can't read, since it isn't a literal: ${REFUSED}`;
}

// A navigation of the frame, which sends a request to the URL it's given
export function navigation(node: Node, args: Node[], add: Add): void {
  const hosts = hostsOf(args[0]);
  const where = hosts.length > 0 ? `to ${hosts.join(', ')}, which reaches that host` : 'to another page, which reaches its host';
  add('network', 'location', node, `Navigates its frame ${where} once before the app stops the widget`, hosts);
}

// A long base64 or hex literal, or a data: URL's
export function checkLiteral(value: string, node: Node, add: Add): void {
  const data = /^data:[^,]*;base64,/i.exec(value);
  const packed = (data === null ? value : value.slice(data[0].length)).replace(/\s+/g, '');
  if (packed.length < LONG_LITERAL) {
    return;
  }
  const kind = HEX.test(packed) ? 'hex' : BASE64.test(packed) && /\d/.test(packed) && /[A-Z]/.test(packed) && /[a-z]/.test(packed) ? 'base64' : undefined;
  if (kind !== undefined) {
    add('unreadable', kind, node, `Holds a ${kind} literal of ${packed.length.toLocaleString('en')} characters, which a person can't read`);
  }
}

// The host a URL names, when it starts with a literal
export function hostsOf(target: Node | undefined): string[] {
  const text = target === undefined ? undefined : prefixOf(target);
  const host = text === undefined ? undefined : hostOf(text.text, text.whole);
  return host === undefined ? [] : [host];
}
