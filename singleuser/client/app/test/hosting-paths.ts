// The paths that the hosts' configs are checked on: the app's routes, which name no
// file and get the app's page, app.html, those near a folder's or a file's name included, and the release's files.
// And the site's pages and files in the release, the landing page at the root among them, which get
// the site's headers.

const ROUTES = [
  '/~', '/new', '/samples', '/samples/stocks', '/dagboards/microquant/stocks', '/microquant/brickutils/bricks/txt.uppercase', '/docs',
  '/legal', '/docsx/bricks', '/samples/index.htm', '/samplesx/', '/site', '/sitex/a.css',
  '/assets', '/assetsx/index.js', '/pyodide', '/pyodide-frame.htm', '/pyodide-frame.html/x', '/licenses.txt/x', '/logo-d', '/a/assets/x.js',
  '/account', '/account-sign-in.htm', '/robots', '/robots.txt/x', '/sitemap.xm', '/sitemap.xmlx',
];
export const FILES = [
  '/app.html', '/pyodide-frame.html', '/widget-frame.html', '/handoff.html', '/drive-sign-in.html', '/git-sign-in.html', '/account-sign-in.html',
  '/assets/index-Bx1c2d3e.js', '/assets/pyodide.worker-Bx1c2d3e.js', '/assets/index-Bx1c2d3e.css', '/assets/monoserver.worker-Bx1c2d3e.js',
  '/assets/monoserver.worke-Bx1c2d3e.js', '/assets/monoserver-Bx1c2d3e.js',
  '/pyodide/0123456789abcdef/pyodide.asm.mjs', '/pyodide/0123456789abcdef/pyodide.asm.wasm', '/pyodide/0123456789abcdef/numpy-2.2.5-cp314-cp314-pyodide_2025_0_wasm32.whl',
  '/samples/stocks.zip', '/mcp-app/app.js', '/mcp-app/app.css', '/licenses.txt', '/logo-light.svg', '/logo-dark.svg',
  '/sw.js', '/release.json', '/manifest.webmanifest', '/favicon.ico', '/icon-192.png',
];
export const PATHS = [...ROUTES, ...FILES];

/** The site's pages, by their folders' paths, with and without their `/`, and their files, its own files under site/ and at the root, and a missing page. */
export const SITE_PATHS = [
  '/', '/index.html',
  '/docs/', '/docs/index.html', '/docs/bricks/', '/docs/bricks', '/docs/bricks/index.html', '/docs/nowhere/', '/legal/privacy/', '/legal/privacy',
  '/legal/privacy/index.html', '/samples/', '/samples/index.html', '/site/site-Bx1c2d3e.css', '/site/logo-dark-Bx1c2d3e.svg', '/site/analytics-Bx1c2d3e.js',
  '/robots.txt', '/sitemap.xml',
];

/** The site's files in a release, its pages' and its own, which the hosts that serve one get. */
export const SITE_FILES = [
  '/index.html',
  '/docs/index.html', '/docs/bricks/index.html', '/legal/privacy/index.html', '/samples/index.html', '/site/site-Bx1c2d3e.css', '/site/logo-dark-Bx1c2d3e.svg',
  '/site/analytics-Bx1c2d3e.js', '/robots.txt', '/sitemap.xml',
];

/** Where a host redirects `path`, when it's a folder of the site's pages without its `/`, such as /docs. */
export const slashed = (path: string): string | undefined => (SITE_FILES.includes(`${path}/index.html`) ? `${path}/` : undefined);

/** The site's file that a host serves for `path`, or undefined for a 404 or a redirect. */
export const siteFile = (path: string): string | undefined =>
  [path, `${path}index.html`].find((file) => SITE_FILES.includes(file));

/** Whether `path` is under the site's folder of its own files in the release, site/. */
export const siteAsset = (path: string) => path.startsWith('/site/');

/** Whether `path` is under the hashed folders, assets/ and pyodide/. */
export const hashed = (path: string) => /^\/(assets|pyodide)\//.test(path);
