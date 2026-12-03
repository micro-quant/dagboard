// The pseudo-locale's checks: the text a part of the page shows as plain English, which t()
// left out.

// Text that isn't the app's: names of products and languages, examples of names and URLs, and the
// harness's data, such as its source, Workspace, in the folder workspace
const NOT_TEXT = /^(?:[\d\s.,:;·%()/@+-]+|.*\b(?:dagboard\.ai|Dropbox|OneDrive|Google Drive|iCloud|GitHub|GitLab|Anthropic|Claude|ChatGPT|Cursor|npx)\b.*|https?:\/\/\S+|SHA-256|sk-ant-…|English(?: \(Pseudo-Accents\))?|Default|@acme.*|[Ww]orkspace)$/;
// The pseudo-locale's mark: its brackets, or a letter it accents
const PSEUDO = /[[\]~]|[À-ɏḀ-ỿ]/;

/** The text in `root`, its nodes' and its labels', that reads as plain English. */
export function plainEnglish(root: Element): string[] {
  const found: string[] = [];
  const check = (text: string | null | undefined) => {
    const trimmed = text?.trim() ?? '';
    if (/[A-Za-z]{2,}/.test(trimmed) && !PSEUDO.test(trimmed) && !NOT_TEXT.test(trimmed)) found.push(trimmed);
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.parentElement?.closest('style, code, pre, option')) continue;
    check(node.textContent);
  }
  for (const element of root.querySelectorAll('[aria-label], [placeholder], [title]')) {
    for (const name of ['aria-label', 'placeholder', 'title']) check(element.getAttribute(name));
  }
  return found;
}
