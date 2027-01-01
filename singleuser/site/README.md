# dagboard.ai

The dagboard.ai website's pages, as the `@microquant/site` workspace package: the landing page, the docs, the sample gallery, the press kit, and the legal pages, which show microQuant's Termly documents, as static HTML whose only scripts are the landing page's ([below](#the-landing-page)), the gallery's search and filters ([below](#pages)) and, in a build that counts page views, its own analytics file ([below](#analytics)).
The app's release holds them, beside the app's files, at the app's origin ([below](#in-the-apps-release)), and the app is `@microquant/app` ([its README](../client/app/README.md)).
The landing page has the root, `/`, and the app's home is at `/~`.
The site has no Hosting site of its own.

## Run

From the repo root:

```bash
npm ci
npm run dev --workspace @microquant/site       # Vite's dev server, on http://localhost:5173/docs/
npm run build --workspace @microquant/site     # the pages, in singleuser/site/dist/
npm run build --workspace @microquant/site -- --mode release   # the same, failing while a placeholder is left
npm run preview --workspace @microquant/site   # serves dist/, on http://localhost:4173/docs/
npm test --workspace @microquant/site
```

The pages link the app on their own origin, at `/~` and `/samples/<file>`, which only the app's release answers, so in `dev` and `preview` they lead nowhere.
The docs name the app's host, `dagboard.ai`; `SITE_APP_URL` names another app, ending in `/`, such as `SITE_APP_URL=http://localhost:4174/`, whose host they name.
`SITE_PLAUSIBLE_DOMAIN` names the Plausible site that its page views count for, such as `SITE_PLAUSIBLE_DOMAIN=dagboard.ai` ([below](#analytics)); unset, as in dev and the tests, no page loads it.
`SITE_PRIVACY_EMAIL` names the address that the Your data page gives for privacy requests ([below](#the-legal-pages)); unset, it's `privacy@dagboard.ai` (`PRIVACY_EMAIL`).

## Pages

Each HTML file in `src/` is a page, built to the same path: the landing page, `index.html` (`/`, [below](#the-landing-page)), the docs in `docs/` (`/docs/`, [below](#the-docs)), the legal pages `legal/terms/`, `legal/privacy/`, `legal/cookies/` and `legal/disclaimer/`, and `legal/your-data/` ([below](#the-legal-pages)), the gallery, `samples/` (`/samples/`), and the press kit, `press/` (`/press/`, [below](#the-press-kit)). A page has its `<title>`, its description and one `<main>`. `vite/pages.ts`, a Vite plugin, does the rest:
- **The layout.** To every page but the landing page, it adds the shared head, with the stylesheet (`src/site.css`), the favicons and, in a build that counts page views, the analytics script, and the header, with the logo, `NAV`'s Docs and Samples, and Open the app, at `/~`. Every page, the landing page too, has the same footer, with `NAV`'s pages, the press kit (`ABOUT`), the legal pages and Your data, and the community's links (`COMMUNITY`, from the app's config, as the app's welcome lists them): the public repo on GitHub, the Discord that the app's Learn more links too, and the mailing list, each once the config has its URL, in a new tab. On a phone, the header shows only the logo and Open the app.
- **Brand.** The logos and favicons are the app's own files, read from `singleuser/client/app/public/`, so a new brand replaces one set. The light or dark one shows by the system's `prefers-color-scheme`. The build hashes them into `site/` and inlines none (`assetsInlineLimit: 0`).
- **Theme.** `src/theme.css` holds the colours, light and dark by the system's `prefers-color-scheme`, the fonts, the eyebrow and the footer that every page shares, the landing page too, so change a colour there.
  `src/site.css` styles the docs, the legal pages, the gallery and the press kit with it, and `src/landing/` the landing page.
- **Fonts.** The site uses the app's fonts, Geist and Geist Mono, from the same Fontsource packages' Latin files as the app's (`src/theme.css`), which the build hashes into `site/`, so its policy allows fonts from its own origin only (`vite/headers.ts`).
  The system's fonts show text outside Latin.
- **The docs' text** is set in `.prose`: a measure of about 70 characters, three heading sizes, each section set off by a rule above its heading, and lists, tables, code and callouts (`blockquote` or `aside`) styled to match.
- **The gallery.** `<div data-gallery></div>`, on the gallery's page, becomes one card per sample of `@microquant/samples`' `SAMPLES`, or, in an app's release built with its default sources, of the samples' default source, as the app's pages show them, mixed across the categories as the app's home row shows them (`mixedSamples`), drawn as the landing page's samples are.
  Each card is one link to `/samples/<file>`, which imports the sample and opens its dagboard in the app, with a ring when the keyboard focuses it.
  It holds the picture of the sample's first chart, the app's own `/samples/<file>.svg`, then the title, the line, and its category, its bricks' language and its data, made up or public, from its tags, each named on hover.
  The credit and licence end it, smaller, as text, with no link out.
  A new sample shows here as soon as it is in the index.
- **The gallery's search and filters.** Above the cards, a search box, menus for Language and Data, and rows of choices for Use and Topic (`galleryTools` and `GALLERY_FILTERS`), then the count of the samples shown.
  Use is the index's `uses`, what a sample suits, such as teaching or research, and Topic its category; Language and Data come from its tags, Data being public, made up, or live from a web API.
  A filter shows only once at least two values are there to pick, so Use stays hidden for an index without `uses`.
  Each card names its value of each filter, and the search also reads its tags, uses and data's credit, which the card doesn't show.
  The page's one script, `src/gallery.ts`, which the build bundles into `site/samples-<hash>.js`, shows the bar and hides the cards that don't match, as the visitor types and picks: the search matches every word typed, in any order, ignoring case and accents.
  It keeps the search and filters in the page's address (`?q=`, `?use=`, `?topic=`, `?language=`, `?data=`), so a filtered gallery can be linked.
  Without the script, the page shows every card and no bar.
  The bar is no `<form>`, since nothing is sent.
- **The docs' menu.** `<nav data-docs></nav>` becomes the docs' menu: the docs' index and each page of `DOCS`, in its order, with the page itself marked `aria-current="page"`.
- **The legal frame.** `<div data-legal></div>` becomes the page's Termly document from `LEGAL`, in a frame, with a link that opens it on Termly.
- **The app** is `/~` for `%APP_URL%` in a page, and `%APP_HOST%` its host.
- **The address for privacy requests** is `%PRIVACY_EMAIL%` in a page.
- **Links.** The build fails on a link of its own or file that resolves to nothing in it, an `#id` that its page lacks, or a page's path without its `/`. It leaves the app's paths, every path but the site's (`isSitePath()`), to the release's other files.
- **Placeholders** are elements with `data-placeholder="<name>"`, which show highlighted. The build lists them, and fails in `--mode release` while one is left. None is left now.
- **Search engines.** The build writes `sitemap.xml`, which lists the app's home and every page it builds, each at its folder's URL on the app's host (`SITE_APP_URL`, or `https://dagboard.ai/`), and `robots.txt`, which allows every path and names the sitemap.
  A new page is in the sitemap with no change to it.
  The sitemap gives no dates, since a build doesn't know when a page's text last changed.

## The landing page

`src/index.html` is the hero, which fills the screen: a question, a one-line prompt with its button, links to a few samples for a visitor with no AI (`HERO_SAMPLES`, in `vite/landing.ts`), and a cue to scroll.
It says nothing about the app, which only a visitor who scrolls reads about.
- **The prompt** (`src/landing/landing.ts`) hands its text to the app's `/new`, as a draft, so the app's home opens with it in its own prompt, focused, and nothing is sent until the visitor presses Go there.
  Enter submits it, and Shift+Enter starts a new line.
- **The sections** under the hero are React components in `src/landing/`, which the build renders into the page (`vite/landing.ts`).
  The interactive ones, those of `island-list.ts`, go live once the visitor scrolls, when the page loads `islands.tsx`: the hero loads no React.
  The markup has no `style` attribute, which the policy refuses: use a class, or set the property from the script.
- **Returning visitors.** An inline script at the top of the head sends a device that has opened the app to `/~` before anything paints.
  The app marks the device in localStorage, as `dagboard.returning`, each time it starts, and a page that the app's Service Worker controls counts too.
  The landing page stays for an address with a fragment, and for a visitor who comes from a page of the same origin.
  A link to it is `LANDING_PATH`, `/#top`, as the app's Visit website and the site's logo have it, not `/`: Firefox names no referrer once the app's Service Worker controls the page.
  An address with `?settings=<id>` always goes to the app.
- **The policy** names the inline script by its hash (`vite/headers.ts`), so a change to the script needs the host's headers with it.
- **The colours** are light only.

## The docs

The docs are for someone using the app: `docs/index.html` and a page per entry of `DOCS`, each `docs/<path>/index.html`: Getting started, Use dagboard.ai with Claude, Dagboards, Logic Bricks, R bricks, Converting code and spreadsheets, Widget packages, Bundles and export, Sources and sharing, Set up AI, Where your work is kept, Browsers, and Frequently asked questions.
The app's Learn more, Search and Make open these pages, and its Search reads their headings from the app's own files.
So each page's text is the app's file of it, `<path>.html` in [the app's `src/docs/`](../client/app/src/docs/), and `DOCS`, with each page's title and description, is the app's `src/docs/pages.ts`.
Each page here is a shell, whose `<main class="docs">` holds the menu and `<article data-doc></article>`, which the plugin makes the page's `<article class="prose">`, with its title, its text and the next page.
It links another page at its `/docs/` path, a legal page, which the app links as `/legal/<path>`, at its own, `/legal/<path>/`, the app's gallery at the gallery's page, `/samples/`, the app's other pages in the app, a Settings section at `/?settings=<id>`, which the app opens at that section, and what no address opens, such as Make, at the app's home page, `/`.

- **Sources.** Each claim comes from what the code does, through the READMEs of the app, the monoserver, backend-worker, the Pyodide host, the samples and the two libraries, and the labels the app shows (ui-core, ui-kit and the app's own). A change there that a page states should change the page too.
- **No sizes or timings,** which change with each release, and no links to the source in the docs' text: the footer links the public repo, as the community's.
- **A new page** gets its file and an entry in `DOCS` in the app, a line on the docs' index, and a shell here.

## The legal pages

The legal pages show microQuant's documents, kept and updated in Termly, as microquant.io does: Terms of Service (`/legal/terms/`), Privacy Policy (`/legal/privacy/`), Cookie Policy (`/legal/cookies/`) and Disclaimer (`/legal/disclaimer/`), at the app's paths for them. `LEGAL` in `vite/pages.ts` is the single-user edition's documents of the list that the app and studio read too, `@microquant/contracts/legal`, each with its page's path and its document's address on `app.termly.io`, and the footer links them in its order. Each page's `<div data-legal></div>` becomes an `<iframe>` of that address, with no Termly script on the page, and a link that opens it. A change to a document's text is made in Termly; a new document gets an entry in the shared list and a page here, which `test/site.test.ts` checks. How the app keeps the work and the AI key stays in the docs.

**Your data** (`/legal/your-data/`) is the page that the privacy policy links for requests about one's personal data.
It's the site's own page, with no Termly document and no script, and the footer lists it after the legal pages (`FOOTER`).
It says what dagboard.ai keeps without an account, links Settings → Account, at `/~?settings=account`, which the app opens at that section, to download one's data or delete the account, gives the address for anything else, and says how long an answer takes.
The address is `privacy@dagboard.ai`, on `dagboard.ai` like Dagboard.ai's other addresses, unless `SITE_PRIVACY_EMAIL` names another. It can't be on `microquant.io`, which the app's release refuses.

## The press kit

`/press/` is the page for writing about dagboard.ai, which only the footer links: what it is, a fact sheet, the logos to download, screenshots and the press contact.
- **The facts** are the app's and the libraries' own, as the docs' are: the fact sheet's samples count is the gallery's, and its Source row is the app's config's public repo, which shows once the config has it (`pressFacts` in `vite/press.ts`).
  No number but those, no quote and no claim the code doesn't support.
- **The logos** are the app's brand files, which the build copies into `press/` under names that say what they are, `dagboard-logo-light.svg`, `dagboard-logo-dark.svg` and `dagboard-icon-512.png`, for the page's download links, and `vite dev` serves there too (`PRESS_LOGOS`).
  The page says that they're microQuant's artwork, outside the Apache License, as the repository's `NOTICE` does.
- **What a person fills in** is `PRESS` in `vite/press.ts`:
  - `contact`, the address for press questions; without it, the page sends the press to the community's links;
  - `screenshots`, each a file in `src/press/`, such as `welcome.png`, with its alternative text and its caption, which the build hashes into `site/`; without any, the page has no Screenshots section.

  So the page never shows an empty slot, and a release builds whether or not they're filled.

## In the app's release

The app's release build holds the site's pages, so they're served from the app's origin as static pages, with no script but the gallery's and the analytics one.
`siteConfig({ outDir })` builds them into the app's folder, which it doesn't empty:
- **Pages:** those under `docs/`, `legal/` and `press/`, with the press kit's logos, and the gallery's `samples/index.html` (`IN_APP_FOLDERS` and `IN_APP_PAGES` in `vite/pages.ts`), with no 404 page, since the app answers every other path.
- **Files at the root:** `robots.txt` and `sitemap.xml` (`IN_APP_FILES`).
- **Their files** go in `site/` (`IN_APP_ASSETS`), never in the app's `assets/`.
- **Links:** every link to the app is on the same origin: `/` and `/samples/<file>`.

The app's host serves them with the site's headers ([below](#hosting-it)), and its Service Worker leaves them to the network ([the app's README](../client/app/README.md#hosting-it)).

## Analytics

With `SITE_PLAUSIBLE_DOMAIN` set, every page loads the analytics script too, `src/analytics.ts`, which the build bundles with Plausible's tracker from npm (`@plausible-analytics/tracker`) into `site/analytics-<hash>.js`. There's no inline script and no script from another host.

- **What it counts:** the page's view, how long it was open and how far it was scrolled, sent to `plausible.io` for that site. Plausible counts visits in aggregate, with no cookie and nothing kept in the browser.
- **What it sends of the page:** its URL with no hash, and with only the query parameters Plausible reads a visit's source from (`SOURCE_PARAMS`: `ref`, `source` and the `utm_` ones), and the referrer's origin only, or none for the site's own pages.
- **When it sends nothing:** from `localhost`, from a browser under automation, or while `localStorage`'s `plausible_ignore` is `"true"`, as the tracker does.
- **The app** counts its own page views, under its own Plausible site ([its README](../client/app/README.md#error-reports-and-analytics)).

## Requests

The site sets no cookie, keeps nothing in the browser's storage and loads only its own files: its pages, one stylesheet, the logos and the favicons, and in a build that counts page views, its analytics script, and on the gallery, its search and filters' script and the samples' pictures, the app's files on the same origin. The exceptions are:
- each legal page's frame, which loads its document from `app.termly.io` (what the frame loads is Termly's);
- with analytics, the counts the script sends to `plausible.io` ([above](#analytics)).

Without `SITE_PLAUSIBLE_DOMAIN`, no page but the gallery runs a script. Its only links out are the footer's community links, from each legal page to its Termly document, from Your data to its email, and from the press kit to its contact, and the rest are on its origin, the app's included, as are the gallery's pictures, which are the app's files. It registers no Service Worker; the app's leaves its pages to the network.

## Hosting it

The app's host serves the site's pages and files in the release ([the app's README](../client/app/README.md#hosting-it)), from `vite/headers.ts`:

- these headers on every file of theirs:
  - `Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; frame-src https://app.termly.io; script-src 'self'; connect-src https://plausible.io`, for a build with `SITE_PLAUSIBLE_DOMAIN`. Without it, the same with no `connect-src`;
  - `X-Content-Type-Options: nosniff`;
- none of the app's COOP, COEP or CORP, so Termly's frames load;
- `Cache-Control: public, max-age=31536000, immutable` for `site/`, whose names hold their hashes, and `no-cache`, with an `ETag`, for the pages;
- a folder's `index.html` for its path, such as `/legal/privacy/`, a redirect (301) from a path without its `/`, such as `/legal/privacy`, to the path with it, and a 404 for a path under their folders that names nothing.

`vite/headers.ts` holds the headers, `siteHeaders`, and a Vite plugin sends them on every response of `vite dev` and `vite preview`. In dev only, the policy adds what Vite's client needs: its script and WebSocket, and a nonce, new at each start, for its scripts and styles.

## Tests

`npm test --workspace @microquant/site` runs:
- `test/site.test.ts`, on a build of the site into a temporary folder that holds the app's files, with the app at another URL: only the docs, the legal pages, the gallery and the press kit, beside the app's files, with their own in `site/` and the press kit's logos in `press/`, the press kit's facts, logos and contact, the layout, with the header's Docs, Samples and Open the app at `/`, the footer's legal pages, a card per sample, one link into the app with its picture, with the gallery's search and filters, the docs' menu on each docs page with that page marked, their titles and descriptions, and no size, timing or link to the source in their text, the app's host in the docs, links out only to the community's, from each legal page, to its Termly document, and from Your data, every link of its own resolving, no script but the gallery's, and no inline style or form, one frame on each legal page, of its Termly document, and nothing loaded but the site's files and the gallery's pictures, the links' teal against the page, no placeholder left, the sitemap, with the app's home and every page, and `robots.txt`, which names it, and a release build that passes. Then a build with a Plausible site: the site's own `site/analytics-<hash>.js` on every page, and the gallery's script on its page, with no inline script, which counts for that site and names no host but `plausible.io`;
- `test/pages.test.ts`: the plugin on fixture pages, with the gallery's escaping, card, facts, search and filters, the docs' links and menu, the legal frame, the app at `/` and its host, the layout, a broken link of its own, a page without its `/` and a missing id, the paths it leaves to the app, the sitemap and `robots.txt`, and the release build with and without a placeholder;
- `test/headers.test.ts`: the headers from `vite preview` on a page, its stylesheet and a logo, and from `vite dev`, with the nonce on Vite's client, and what a build that counts page views adds to them;
- `test/gallery.test.ts`, in jsdom on the gallery's cards and bar: the search and each filter, combined, the count, the line when none matches and Clear, and the page's address;
- `test/analytics.test.ts`, in jsdom with Plausible's endpoint stubbed: the script's page view, with its URL's hash, other parameters and the referrer's path dropped, and no cookie or storage.
