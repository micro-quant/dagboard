// Reading an ESTree syntax tree, as acorn gives one: its nodes in order, which names are
// references, and the text an expression gives, with the constants a script declares

// The nodes whose names that aren't references are ones the code declares
const BINDINGS = new Set([
  'VariableDeclarator', 'FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ClassDeclaration', 'ClassExpression', 'CatchClause',
  'ImportSpecifier', 'ImportDefaultSpecifier', 'ImportNamespaceSpecifier',
]);

export interface Node {
  type: string;
  start: number;
  loc?: { start: { line: number; column: number } };
  [key: string]: unknown;
}

// Gives each reference to a constant its text, as `constant`: a name the script declares once, as
// a const whose value is literal text. A name it also declares another way, such as a parameter,
// isn't one, since the scan doesn't follow scopes.
export function resolveConstants(program: Node): void {
  const texts = new Map<string, string>();
  const declared = new Map<string, number>();
  const references: Node[] = [];
  visit(program, (node, parent, key) => {
    if (node.type === 'VariableDeclaration' && node.kind === 'const') {
      for (const { id, init } of node.declarations as { id: Node; init: Node | null }[]) {
        const text = init === null ? undefined : prefixOf(init);
        if (id.type === 'Identifier' && text?.whole === true) {
          texts.set(id.name as string, text.text);
        }
      }
    } else if (node.type === 'Identifier') {
      const name = node.name as string;
      if (isReference(parent, key)) {
        references.push(node);
      } else if (BINDINGS.has(parent?.type ?? '')) {
        declared.set(name, (declared.get(name) ?? 0) + 1);
      }
    }
  });
  for (const node of references) {
    const name = node.name as string;
    if (texts.has(name) && declared.get(name) === 1) {
      node.constant = texts.get(name);
    }
  }
}

// Whether an identifier is read as a variable, rather than a property's name, a label, or a name the code declares
export function isReference(parent: Node | undefined, key: string): boolean {
  if (parent === undefined) {
    return false;
  }
  switch (parent.type) {
    case 'MemberExpression':
      return key !== 'property' || parent.computed === true;
    case 'Property':
    case 'MethodDefinition':
    case 'PropertyDefinition':
      return key !== 'key' || parent.computed === true;
    case 'VariableDeclarator':
      return key !== 'id';
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return key !== 'id' && key !== 'params';
    case 'ClassDeclaration':
    case 'ClassExpression':
      return key !== 'id';
    case 'CatchClause':
      return key !== 'param';
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'MetaProperty':
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'ExportSpecifier':
      return false;
    default:
      return true;
  }
}

// A member's property name, when the code gives it: `a.b` and `a['b']`
export function propertyName(member: Node): string | undefined {
  const property = member.property as Node;
  if (member.computed !== true) {
    return property.type === 'Identifier' ? property.name as string : undefined;
  }
  const text = prefixOf(property);
  return text?.whole === true ? text.text : undefined;
}

// Whether an expression is the frame's location: `location`, or a `location` of the window or document
export function isLocation(node: Node): boolean {
  return (node.type === 'Identifier' && node.name === 'location') || (node.type === 'MemberExpression' && propertyName(node) === 'location');
}

// Whether a timer's argument is text rather than a function: a string, a template, a constant or a sum with one
export function isText(node: Node): boolean {
  return (node.type === 'Literal' && typeof node.value === 'string') || node.type === 'TemplateLiteral' || typeof node.constant === 'string'
    || (node.type === 'BinaryExpression' && node.operator === '+' && (isText(node.left as Node) || isText(node.right as Node)));
}

// The text an expression starts with, when the code gives it, and whether that's all of it
export function prefixOf(node: Node): { text: string; whole: boolean } | undefined {
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return { text: node.value, whole: true };
  }
  if (typeof node.constant === 'string') {
    return { text: node.constant, whole: true };
  }
  if (node.type === 'TemplateLiteral') {
    const [first] = node.quasis as Node[];
    const cooked = (first?.value as { cooked?: string | null } | undefined)?.cooked;
    return typeof cooked === 'string' ? { text: cooked, whole: (node.expressions as Node[]).length === 0 } : undefined;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = prefixOf(node.left as Node);
    return left === undefined ? undefined : { text: left.text, whole: false };
  }
  return undefined;
}

export const firstArgument = (call: Node | undefined): Node | undefined => (call?.arguments as Node[] | undefined)?.[0];

// Each node of a syntax tree in source order, with its parent and the key the parent holds it at,
// without recursion, so a deeply nested script can't overflow the stack
export function visit(root: Node, onNode: (node: Node, parent: Node | undefined, key: string) => void): void {
  const stack: [Node, Node | undefined, string][] = [[root, undefined, '']];
  while (stack.length > 0) {
    const [node, parent, key] = stack.pop()!;
    onNode(node, parent, key);
    const children: [Node, Node, string][] = [];
    for (const [name, value] of Object.entries(node)) {
      if (name === 'loc') {
        continue;
      }
      for (const child of Array.isArray(value) ? value : [value]) {
        if (isNode(child)) {
          children.push([child, node, name]);
        }
      }
    }
    stack.push(...children.reverse());
  }
}

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
