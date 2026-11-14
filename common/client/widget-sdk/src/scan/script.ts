// A widget's script, parsed with the parser the caller passes and never run, and its findings

import type { ScanFinding } from '@microquant/contracts/code-review';

import { type Add, checkGlobal, checkLiteral, contacts, hostsOf, navigation } from './checks.ts';
import { type Found, finding } from './findings.ts';
import { type Node, firstArgument, isLocation, isReference, propertyName, resolveConstants, visit } from './syntax.ts';

// How many names an obfuscator's, such as _0x3f2a, make a script unreadable
const OBFUSCATED_NAMES = 3;

// The names of the frame's global object
const GLOBALS = new Set(['window', 'self', 'globalThis']);

/** A JavaScript parser, as acorn's `parse`: it gives an ESTree program, with each node's location. */
export type ParseScript = (
  code: string,
  options: { ecmaVersion: 'latest'; sourceType: 'script' | 'module'; locations: true; allowHashBang: true },
) => unknown;

export function scanScript(code: string, parse: ParseScript): Found {
  let program: Node;
  try {
    program = parseProgram(parse, code);
  } catch (err) {
    return unparsed(err);
  }
  resolveConstants(program);
  const findings: ScanFinding[] = [];
  const scan: Scan = {
    add: (rule, name, node, message, hosts = []) => {
      const { line, column } = node.loc!.start;
      findings.push(finding(rule, name, line, column + 1, message, hosts));
    },
    literals: [],
    obfuscated: new Map(),
  };
  visit(program, (node, parent, key) => {
    switch (node.type) {
      case 'Identifier':
        checkName(node, parent, key, scan);
        break;
      case 'MemberExpression':
        checkMember(node, calleeOf(parent, key), scan.add);
        break;
      case 'AssignmentExpression':
        checkAssignment(node, scan.add);
        break;
      case 'ImportExpression':
      case 'ImportDeclaration':
        checkImport(node, scan.add);
        break;
      case 'Literal':
        if (typeof node.value === 'string') {
          checkText(node.value, node, scan);
        }
        break;
      case 'TemplateElement': {
        const cooked = (node.value as { cooked?: string | null }).cooked;
        if (typeof cooked === 'string') {
          checkText(cooked, node, scan);
        }
        break;
      }
    }
  });
  checkObfuscated(scan);
  return { findings, literals: scan.literals };
}

// What a scan keeps as it walks the script: how it adds a finding, the text literals, and the
// names an obfuscator would give, each at its first use
interface Scan {
  add: Add;
  literals: string[];
  obfuscated: Map<string, Node>;
}

// The script's syntax tree, read as a classic script, or as a module where that fails. Code that
// is neither throws the classic script's error, which says where it stopped.
function parseProgram(parse: ParseScript, code: string): Node {
  try {
    return parseScript(parse, code, 'script');
  } catch (err) {
    try {
      return parseScript(parse, code, 'module');
    } catch {
      throw err;
    }
  }
}

// What the scan finds in a script that doesn't parse: that alone, where the parser stopped
function unparsed(err: unknown): Found {
  const loc = (err as { loc?: { line: number; column: number } }).loc;
  const why = (err instanceof Error ? err.message : String(err)).replace(/ \(\d+:\d+\)$/, '');
  return { findings: [finding('unreadable', null, loc?.line ?? null, loc === undefined ? null : loc.column + 1, `It doesn't parse, so it wasn't checked: ${why}`)], literals: [] };
}

// The call or `new` that a node is the callee of, with a tagged template as its tag's call
function calleeOf(parent: Node | undefined, key: string): Node | undefined {
  if ((parent?.type === 'CallExpression' || parent?.type === 'NewExpression') && key === 'callee') {
    return parent;
  }
  return parent?.type === 'TaggedTemplateExpression' && key === 'tag' ? taggedCall(parent) : undefined;
}

// A name: one an obfuscator would give, and a global the script reads
function checkName(node: Node, parent: Node | undefined, key: string, { add, obfuscated }: Scan): void {
  const name = node.name as string;
  if (/^_0x[0-9a-f]{4,}$/i.test(name) && !obfuscated.has(name)) {
    obfuscated.set(name, node);
  }
  if (isReference(parent, key)) {
    checkGlobal(name, node, calleeOf(parent, key), add);
  }
}

// A member: a global of the frame's global object, sendBeacon, a function made through
// `.constructor`, and the location's assign() and replace()
function checkMember(node: Node, callee: Node | undefined, add: Add): void {
  const property = propertyName(node);
  const object = node.object as Node;
  if (object.type === 'Identifier' && GLOBALS.has(object.name as string)) {
    if (property === undefined) {
      add('dynamic-code', `${object.name as string}[…]`, node, `Looks up a global of ${object.name as string} by a name the scan can't read, which can hide what it calls`);
    } else {
      checkGlobal(property, node, callee, add);
    }
  } else if (property === 'sendBeacon') {
    add('network', 'sendBeacon', node, contacts(`${callee === undefined ? 'Uses' : 'Calls'} sendBeacon`, firstArgument(callee)), hostsOf(firstArgument(callee)));
  } else if (property === 'constructor' && callee !== undefined && (callee.arguments as Node[]).length > 0) {
    add('dynamic-code', 'constructor', node, "Calls a constructor through .constructor, which can make a function from text: the widget's frame refuses that");
  } else if ((property === 'assign' || property === 'replace') && callee !== undefined && isLocation(object)) {
    navigation(node, callee.arguments as Node[], add);
  }
}

// An assignment to the frame's location or its href, which navigates the frame
function checkAssignment(node: Node, add: Add): void {
  const target = node.left as Node;
  if (isLocation(target) || (target.type === 'MemberExpression' && propertyName(target) === 'href' && isLocation(target.object as Node))) {
    navigation(node, [node.right as Node], add);
  }
}

// An import, static or import(), which loads a module from where its source names
function checkImport(node: Node, add: Add): void {
  const source = node.source as Node;
  const [name, what] = node.type === 'ImportExpression' ? ['import()', 'Calls import()'] : ['import', 'Imports a module'];
  add('network', name, node, contacts(what, source), hostsOf(source));
}

// A string's or a template's text, kept for the hosts its URLs name, and checked for encoded data
function checkText(text: string, node: Node, { add, literals }: Scan): void {
  literals.push(text);
  checkLiteral(text, node, add);
}

// Enough names like an obfuscator's make the script unreadable, found at the first in the script
function checkObfuscated({ add, obfuscated }: Scan): void {
  if (obfuscated.size >= OBFUSCATED_NAMES) {
    const [name, node] = [...obfuscated].sort(([, a], [, b]) => a.start - b.start)[0]!;
    add('unreadable', 'obfuscated', node, `It names things like ${name}, as obfuscators do, so a person can't read it`);
  }
}

// A tagged template as the call it is: its tag called with the template's strings, which a timer,
// Function or fetch turns into text, so Function`return this` makes a function from text as
// Function('return this') does
const taggedCall = (tagged: Node): Node => ({ type: 'CallExpression', start: tagged.start, arguments: [tagged.quasi as Node] });

const parseScript = (parse: ParseScript, code: string, sourceType: 'script' | 'module'): Node =>
  parse(code, { ecmaVersion: 'latest', sourceType, locations: true, allowHashBang: true }) as Node;
