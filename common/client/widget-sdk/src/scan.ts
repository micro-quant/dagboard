// The static checks of an outside widget's code, as bridge_core.scan's are of Python: its script
// and stylesheet, read without running them, with code-scan.json's rules.
//
// They serve the single-user monoserver's CodeReview Scan, where the user decides whether to trust
// them, and the automated checks of a registry that publishes extensions.
//
// A widget runs in a sandboxed frame whose policy refuses text run as code and every connection
// (widget-sdk's frame-document.ts), so most findings are code trying what the frame won't let it
// do, which is worth knowing all the same.
//
// The rules:
// - dynamic-code: eval, Function, a timer given text, a function made through `.constructor`, and
//   a global looked up by a name the scan can't read;
// - network: fetch, XMLHttpRequest, WebSocket, EventSource, WebTransport, sendBeacon and import(),
//   RTCPeerConnection, which the frame's policy doesn't cover, and navigating the frame, which
//   reaches a host once before the app stops the widget; in a stylesheet, @import and url(), apart
//   from the data: and blob: URLs the frame allows;
// - unreadable: a script that doesn't parse, and code a person can't read: minified, obfuscated,
//   or a long base64 or hex literal.
//
// The script is parsed with acorn, which the caller passes, so the SDK depends on no parser, as an
// own widget's is (the monoserver's widgets/created.ts), and never run.
//
// A name declared once, as a const of literal text, reads as its text, as a bundler leaves the
// SDK's own names: `globalThis[PORT_GLOBAL]` is a lookup the scan can read.

import type { ReviewFile, ScannedFile } from '@microquant/contracts/code-review';

import { finding, hostOf, sorted } from './scan/findings.ts';
import { type ParseScript, scanScript } from './scan/script.ts';
import { scanStylesheet } from './scan/stylesheet.ts';

export type { ParseScript } from './scan/script.ts';

// The longest line a person reads, in characters: a longer one is minified code's
const LONG_LINE = 1000;

/**
 * A widget file's findings, in line order, and the hosts it names when it has a network finding, as
 * code-scan.json has a file's. A script is parsed with `parse`, such as acorn's.
 */
export function scanWidgetFile({ path, text }: ReviewFile, parse: ParseScript): ScannedFile {
  const code = text.replace(/\r\n?/g, '\n');
  const { findings, literals } = /\.css$/i.test(path) ? scanStylesheet(code) : scanScript(code, parse);
  const long = code.split('\n').findIndex((line) => line.length > LONG_LINE);
  if (long !== -1) {
    const length = code.split('\n')[long]!.length;
    findings.push(finding('unreadable', 'minified', long + 1, null, `Line ${long + 1} has ${length.toLocaleString('en')} characters, as minified code has, so a person can't read it`));
  }
  findings.sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0));
  const network = findings.some(({ rule }) => rule === 'network');
  const hosts = network ? sorted([...findings.flatMap(({ hosts }) => hosts), ...literals.flatMap((literal) => hostOf(literal, true) ?? [])]) : [];
  return { file: path, hosts, findings };
}
