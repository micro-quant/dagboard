// A widget's CSS setting, kept to the widget's own box. The setting is written into the block of
// the box's class, so a closing brace that matches no opening one ends that block, and every rule
// after it would apply to the whole page. Each rule here is compiled as Emotion compiles the box's
// styles, and only the rules for the box and what it holds are kept.
import createCache, { type EmotionCache, type StylisElement } from '@emotion/cache';

// The class the CSS is compiled under, which no rule of the app's has
const SCOPE = '.mq-widget-css-scope';

// The at-rules that hold rules for the box: each rule in them is checked as one outside them is
const WRAPPERS = new Set(['@media', '@supports', '@container', '@layer']);

// The at-rules whose rules are an animation's frames, not elements the page holds
const KEYFRAMES = new Set(['@keyframes', '@-webkit-keyframes']);

// Whether the scope's class starts at `at` in the selector, as a class of its own
const scopeAt = (selector: string, at: number) =>
  selector.startsWith(SCOPE, at) &&
  !/[\w-]/.test(selector.charAt(at + SCOPE.length));

/**
 * Whether a selector picks the box or what it holds: its last compound that has the box's class,
 * outside any brackets, is the subject, or followed by a descendant or child combinator, not by a
 * sibling one. So `.dark &` and `& > .a + .b` stay in the box, but `& + p` and `body:has(&)` don't.
 */
function inScope(selector: string): boolean {
  let depth = 0;
  let last = -1;
  for (let at = 0; at < selector.length; at++) {
    const char = selector[at]!;
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (depth === 0 && scopeAt(selector, at)) last = at;
  }
  if (last < 0) return false;
  depth = 0;
  for (let at = last + SCOPE.length; at < selector.length; at++) {
    const char = selector[at]!;
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (depth > 0) continue;
    else if (char === ' ' || char === '>') return true;
    else if (char === '+' || char === '~') return false;
  }
  return true;
}

/** Whether the element is inside an animation's frames. */
function inKeyframes(element: StylisElement): boolean {
  for (let at = element.parent; at; at = at.parent) {
    if (KEYFRAMES.has(at.type)) return true;
  }
  return false;
}

/** Whether a compiled element applies to the box and what it holds alone. */
function staysInBox(element: StylisElement): boolean {
  switch (element.type) {
    case 'decl':
    case 'comm':
      return true;
    case 'rule':
      return (
        inKeyframes(element) ||
        (Array.isArray(element.props) ? element.props : [element.props]).every(
          inScope
        )
      );
    default:
      // Any other at-rule, such as @font-face, @import or @page, applies to the whole page
      return WRAPPERS.has(element.type) || KEYFRAMES.has(element.type);
  }
}

// Whether the CSS being compiled had a rule dropped, and the rules it compiled to
let dropped = false;
let compiled: string[] = [];

let cache: EmotionCache | undefined;

// A cache that compiles alone, with a check that empties every element that would reach outside
// the box: with no selectors, children or text, it compiles to nothing, not even an empty rule
const compiler = () =>
  (cache ??= createCache({
    key: 'mq-widget-css',
    container: document.createElement('div'),
    stylisPlugins: [
      (element) => {
        if (staysInBox(element)) return;
        dropped = true;
        element.props = [];
        element.children = [];
        element.value = '';
      },
    ],
  }));

/**
 * The CSS, for the block of a widget's box, with only its rules for the box and what it holds:
 * as it is when they're all it has, and otherwise those rules alone, each under `&`, the box.
 */
export function scopedCss(css: string): string {
  dropped = false;
  compiled = [];
  const sheet = { insert: (rule: string) => compiled.push(rule) };
  compiler().insert(
    SCOPE,
    { name: 'scoped', styles: css, next: undefined },
    sheet as unknown as EmotionCache['sheet'],
    false
  );
  return dropped ? compiled.map((rule) => rule.replaceAll(SCOPE, '&')).join('\n') : css;
}
