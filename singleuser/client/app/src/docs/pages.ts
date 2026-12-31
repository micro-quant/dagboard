// The app's docs, which Learn more's Docs opens at /docs/: the HTML files beside this one,
// index.html at /docs/ and each page of DOCS at /docs/<path>/, the pages that the dagboard.ai site
// builds from them and the app's release carries. The app reads their
// headings, for Search, with vite/docs.ts.

/** An <h2> or <h3> heading of a page, with the id that links to it. */
export interface DocHeading {
  depth: number;
  text: string;
  id: string;
}

/** A page of the docs as vite/docs.ts renders it: its title, its headings, and its HTML, with no title. */
export interface RenderedDoc {
  title: string;
  headings: DocHeading[];
  html: string;
}

/** A page of the docs: its file, `<path>.html`, whose <h1> is its title, and the line that describes it. */
interface DocPage {
  path: string;
  title: string;
  description: string;
}

/** The docs' first page, index.html, which lists the others. */
export const DOCS_HOME: DocPage = {
  path: 'index',
  title: 'Docs',
  description:
    'How to use dagboard.ai: dagboards, Logic and Link Bricks in Python and R, converting code and spreadsheets, widget packages, bundles, sources and sharing, setting up AI, with Claude or your own key, where your work is kept, and answers to frequent questions.',
};

/** The docs' pages, in their menu's order. */
export const DOCS: readonly DocPage[] = [
  {
    path: 'getting-started',
    title: 'Getting started',
    description: 'Open a sample dagboard, change it, then make a dagboard and a Logic Brick of your own.',
  },
  {
    path: 'claude',
    title: 'Use dagboard.ai with Claude',
    description:
      'Step by step: let Claude on the web, on your phone, in Claude Desktop or in Claude Code build and change dagboards in your dagboard.ai tab, with your Claude plan and no API key.',
  },
  {
    path: 'dagboards',
    title: 'Dagboards',
    description: 'A dagboard is a dashboard built from Input, Logic and Viz Bricks: how to build, run, save and print one.',
  },
  {
    path: 'bricks',
    title: 'Logic Bricks',
    description:
      'Logic Bricks are the Python functions behind a dagboard, and Link Bricks the ones that fetch data: how to write one, and what holds when it runs in your browser.',
  },
  {
    path: 'r-bricks',
    title: 'R bricks',
    description: 'Logic Bricks in R, which run in R in your browser: their roxygen tags and types, the R packages they can load, and R and Python in one dagboard.',
  },
  {
    path: 'convert',
    title: 'Converting code and spreadsheets',
    description: 'The assistant turns a notebook, a Python module, a project, a repo, a workbook or a CSV file into a dagboard, which you review before it is saved.',
  },
  {
    path: 'widgets',
    title: 'Widget packages',
    description: 'Input and Viz Bricks beyond the built-in ones come in widget packages: how the assistant makes one, how it runs, and what it holds.',
  },
  {
    path: 'bundles',
    title: 'Bundles and export',
    description: 'Download your dagboard.ai workspace as a bundle, a zip file to keep as a copy, and use it again by unzipping it into a folder or a git repo you keep it in.',
  },
  {
    path: 'sources',
    title: 'Sources and sharing',
    description: 'Open dagboards from a link, a folder or a public git repo, and share yours from a folder or a repo on GitHub or GitLab.',
  },
  {
    path: 'assistant',
    title: 'Set up AI',
    description:
      "The three ways to use AI with dagboard.ai: Claude on the web or your phone, an AI app on your computer through MCP, or the assistant built into dagboard.ai with your own API key, which stays in your browser and goes only to its provider.",
  },
  {
    path: 'storage',
    title: 'Where your work is kept',
    description: 'dagboard.ai keeps your workspace in your browser, and in a folder on your device or a git repo too if you choose one.',
  },
  {
    path: 'browsers',
    title: 'Browsers',
    description: 'Which browsers dagboard.ai supports, and what it needs from them.',
  },
  {
    path: 'faq',
    title: 'Frequently asked questions',
    description:
      'Short answers about dagboard.ai and microQuant, accounts and open source, the ways to use AI and MCP, API keys in Logic Bricks, Python packages in the browser, R, your own data, sharing and getting help.',
  },
];

/** The page at `path`, the docs' first page for none, or undefined for a path that names none. */
export function docPage(path: string | undefined): DocPage | undefined {
  return path === undefined ? DOCS_HOME : DOCS.find((page) => page.path === path);
}

/** The page after `page` in the menu's order, or none after the last. */
export function nextDoc(page: DocPage): DocPage | undefined {
  return page === DOCS_HOME ? DOCS[0] : DOCS[DOCS.indexOf(page) + 1];
}
