// The bricks in brief, as the model reads them where every brick's metadata would be too long:
// list_functions' answer in a conversion, in the chat and over MCP, and search_functions' matches.
// With the default libraries, the full metadata of every brick runs to hundreds of thousands of
// characters, which would stay in the conversation and be sent with every later model call. Each
// brick gets its name, its docstring's first sentence, its inputs, its outputs and its runtime,
// and get_function gives the rest.

// The most of a brick's docstring that a brick list gives: get_function gives the rest
const LIST_DOC_CHARS = 160;
// The most matches a search gives: the model narrows a search that matches more
const SEARCH_LIMIT = 20;
// The most of list_functions' answer over MCP, in characters, that gives each brick in brief: a
// longer list would pass what an AI client shows the model of one tool result
const MCP_LIST_CHARS = 40_000;
// What every brief answer leaves out
const CUT_NOTE = "Each brick's docstring is cut to its first sentence: get_function gives a brick's whole docstring, its inputs' types and fixtures, and its code.";

/**
 * list_functions' answer, brief, without the bricks in `listed`, which gains those it gives, with
 * a note that says what it leaves out: the bricks it left out were listed earlier in the conversation.
 */
export function briefListing(output: string, listed: Set<string> = new Set()): string {
  const { items, before } = briefList(output, listed);
  return JSON.stringify({ items, note: `${CUT_NOTE}${before === 0 ? '' : ` The other ${before} bricks are as listed earlier in this conversation.`}` });
}

/**
 * list_functions' answer over MCP, where an AI client runs the conversation: the chat's brief list
 * (briefListing), or where that would pass MCP_LIST_CHARS, each brick's name alone, under its
 * library, which search_functions and get_function tell more of. Where even the names would pass
 * it, it gives each library's number of bricks, so the answer is always whole JSON, never cut.
 */
export function mcpListing(output: string): string {
  const brief = briefListing(output);
  if (brief.length <= MCP_LIST_CHARS) {
    return brief;
  }
  const ids = Object.keys((JSON.parse(brief) as { items: object }).items);
  // A brick's library is its name up to its last slash: a module path has dots, not slashes
  const libraries: Record<string, string[]> = {};
  for (const id of ids) {
    const library = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'workspace';
    (libraries[library] ??= []).push(id);
  }
  const more = 'search_functions finds the bricks whose name or docstring holds a word, and gives each in brief; get_function gives a brick\'s whole docstring, its inputs and outputs with their types, and its code.';
  const names = JSON.stringify({
    libraries,
    note: `There are ${ids.length} bricks, too many to give each in brief: each is listed by its name, which get_function takes, under its library. ${more}`,
  });
  if (names.length <= MCP_LIST_CHARS) {
    return names;
  }
  return JSON.stringify({
    libraries: Object.fromEntries(Object.entries(libraries).map(([library, bricks]) => [library, bricks.length])),
    note: `There are ${ids.length} bricks, too many to list by name: each library is given with its number of bricks. ${more}`,
  });
}

/**
 * search_functions' answer, from list_functions' answer: the bricks whose name or docstring holds
 * every word of `query`, ignoring case, in brief. Those whose name holds every word come first, then
 * the others, each in the order listed, and no more than SEARCH_LIMIT, with how many more matched.
 * Throws, for the model, on a query with no word.
 */
export function searchFunctions(output: string, query: string): string {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== '');
  if (words.length === 0) {
    throw new Error('query has no word: pass a word of the brick\'s name or of what it does, or call list_functions for every brick');
  }
  let all: Record<string, { doc?: string }>;
  try {
    all = (JSON.parse(output) as { items?: typeof all }).items ?? {};
  } catch {
    return output;
  }
  const holds = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word));
  };
  const matches = Object.entries(all).filter(([id, { doc = '' }]) => holds(`${id}\n${doc}`)).map(([id]) => id);
  const ranked = [...matches.filter((id) => holds(id)), ...matches.filter((id) => !holds(id))];
  const shown = ranked.slice(0, SEARCH_LIMIT);
  // briefList leaves out the bricks it's told were listed: here, every brick but those shown
  const { items } = briefList(output, new Set(Object.keys(all).filter((id) => !shown.includes(id))));
  const more = ranked.length - shown.length;
  const found = shown.length === 0
    ? `No brick's name or docstring holds every word of ${JSON.stringify(query.trim())}: try fewer words, or other ones.`
    : more === 0
      ? CUT_NOTE
      : `${more} more bricks matched: add a word of the brick's name or of what it does to the query to narrow it. ${CUT_NOTE}`;
  return JSON.stringify({ items: Object.fromEntries(shown.map((id) => [id, items[id]])), ...(more > 0 && { more }), note: found });
}

// list_functions's answer, brief, without the bricks in `listed`, which gains those it gives:
// each brick's name, its docstring's first sentence, its inputs and outputs with their kinds, and
// its runtime. An answer it can't read is given as it is.
function briefList(output: string, listed: Set<string>): { items: Record<string, unknown>; before: number } {
  let all: Record<string, { doc?: string; inputs?: { name?: string; spec?: { dataType?: object } }[]; outputs?: { name?: string; dataType?: object }[]; runtime?: string }>;
  try {
    all = (JSON.parse(output) as { items?: typeof all }).items ?? {};
  } catch {
    return { items: { output }, before: 0 };
  }
  const kind = (dataType: object | undefined) => Object.keys(dataType ?? {})[0] ?? 'any';
  const items: Record<string, unknown> = {};
  let before = 0;
  for (const [id, { doc = '', inputs = [], outputs = [], runtime }] of Object.entries(all)) {
    if (listed.has(id)) {
      before++;
      continue;
    }
    listed.add(id);
    items[id] = {
      doc: firstSentence(doc),
      inputs: inputs.map(({ name = '', spec }) => `${name}: ${kind(spec?.dataType)}`),
      outputs: outputs.map(({ name = '', dataType }) => (name === '' ? kind(dataType) : `${name}: ${kind(dataType)}`)),
      ...(runtime !== undefined && { runtime }),
    };
  }
  return { items, before };
}

// A docstring's first sentence, or its first LIST_DOC_CHARS characters, on one line
function firstSentence(doc: string): string {
  const text = doc.trim().split(/\n\s*\n/)[0]!.replace(/\s+/g, ' ');
  const end = text.search(/[.!?](\s|$)/);
  const sentence = end < 0 ? text : text.slice(0, end + 1);
  return sentence.length <= LIST_DOC_CHARS ? sentence : `${sentence.slice(0, LIST_DOC_CHARS - 1)}…`;
}
