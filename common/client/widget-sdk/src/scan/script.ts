// A widget's script, parsed with the parser the caller passes and never run, and its findings

import type { ScanFinding, ScanRule } from '@microquant/contracts/code-review';

import { checkGlobal, checkLiteral, contacts, hostsOf, navigation } from './checks.ts';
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
    program = parseScript(parse, code, 'script');
  } catch (err) {
    try {
      program = parseScript(parse, code, 'module');
    } catch {
      const loc = (err as { loc?: { line: number; column: number } }).loc;
      const why = (err instanceof Error ? err.message : String(err)).replace(/ \(\d+:\d+\)$/, '');
      return { findings: [finding('unreadable', null, loc?.line ?? null, loc === undefined ? null : loc.column + 1, `It doesn't parse, so it wasn't checked: ${why}`)], literals: [] };
    }
  }
  resolveConstants(program);
  const findings: ScanFinding[] = [];
  const literals: string[] = [];
  const obfuscated = new Map<string, Node>();
  const add = (rule: ScanRule, name: string, node: Node, message: string, hosts: string[] = []) => {
    const { line, column } = node.loc!.start;
    findings.push(finding(rule, name, line, column + 1, message, hosts));
  };
  visit(program, (node, parent, key) => {
    const callee = (parent?.type === 'CallExpression' || parent?.type === 'NewExpression') && key === 'callee'
      ? parent
      : parent?.type === 'TaggedTemplateExpression' && key === 'tag' ? taggedCall(parent) : undefined;
    switch (node.type) {
      case 'Identifier': {
        const name = node.name as string;
        if (/^_0x[0-9a-f]{4,}$/i.test(name) && !obfuscated.has(name)) {
          obfuscated.set(name, node);
        }
        if (isReference(parent, key)) {
          checkGlobal(name, node, callee, add);
        }
        break;
      }
      case 'MemberExpression': {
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
        break;
      }
      case 'AssignmentExpression': {
        const target = node.left as Node;
        if (isLocation(target) || (target.type === 'MemberExpression' && propertyName(target) === 'href' && isLocation(target.object as Node))) {
          navigation(node, [node.right as Node], add);
        }
        break;
      }
      case 'ImportExpression':
      case 'ImportDeclaration': {
        const source = node.source as Node;
        const [name, what] = node.type === 'ImportExpression' ? ['import()', 'Calls import()'] : ['import', 'Imports a module'];
        add('network', name, node, contacts(what, source), hostsOf(source));
        break;
      }
      case 'Literal':
        if (typeof node.value === 'string') {
          literals.push(node.value);
          checkLiteral(node.value, node, add);
        }
        break;
      case 'TemplateElement': {
        const cooked = (node.value as { cooked?: string | null }).cooked;
        if (typeof cooked === 'string') {
          literals.push(cooked);
          checkLiteral(cooked, node, add);
        }
        break;
      }
    }
  });
  if (obfuscated.size >= OBFUSCATED_NAMES) {
    const [name, node] = [...obfuscated].sort(([, a], [, b]) => a.start - b.start)[0]!;
    add('unreadable', 'obfuscated', node, `It names things like ${name}, as obfuscators do, so a person can't read it`);
  }
  return { findings, literals };
}

// A tagged template as the call it is: its tag called with the template's strings, which a timer,
// Function or fetch turns into text, so Function`return this` makes a function from text as
// Function('return this') does
const taggedCall = (tagged: Node): Node => ({ type: 'CallExpression', start: tagged.start, arguments: [tagged.quasi as Node] });

const parseScript = (parse: ParseScript, code: string, sourceType: 'script' | 'module'): Node =>
  parse(code, { ecmaVersion: 'latest', sourceType, locations: true, allowHashBang: true }) as Node;
