// The branded loader: an edition's wordmark over a small DAG whose nodes run in turn, as a
// run flows through a dagboard, in plain SVG and CSS. Its markup and styles are strings, so a page
// can draw it from its first paint, before any script runs, within a CSP that allows inline styles
// and no inline script: the single-user app's index.html has them as its splash, and BrandLoader
// draws the same markup in React. A pending screen that mounts while the splash shows takes it
// over where its loop is, so the page has one loader from the first paint until it's ready. An
// edition with a square symbol has it drawn over the DAG instead, where the box is too narrow for
// its wordmark.

/** An edition's colours for the loader in one scheme. */
export interface BrandColors {
  /** The page behind it. */
  background: string;
  /** The wordmark's ink. */
  ink: string;
  /** The wordmark's accent, and a node that has run. */
  accent: string;
  /** A node that runs, and the pulse along the edges. */
  run: string;
  /** A node that waits, and the edges. */
  idle: string;
}

/** Paths in a mark's units, round-capped, in the ink, or in the accent where `accent` is set. */
type BrandPaths = { d: string; accent?: boolean }[];

/** An edition's square symbol, in its wordmark's units and stroke, for where the wordmark doesn't fit. */
export interface BrandSymbol {
  width: number;
  height: number;
  paths: BrandPaths;
}

/** An edition's wordmark, as stroked paths, with its colours in each scheme. */
export interface BrandMark {
  /** The edition's name, which the loader's label reads: "Loading dagboard.ai". */
  name: string;
  /** The wordmark's width and height, in its paths' units. */
  width: number;
  height: number;
  strokeWidth: number;
  /** The paths, round-capped, in the ink, or in the accent where `accent` is set. */
  paths: BrandPaths;
  colors: { light: BrandColors; dark: BrandColors };
  /** Its square symbol, which the loader draws instead in a box narrower than COMPACT_BELOW_PX. */
  symbol?: BrandSymbol;
}

/** The id of the page's splash, which the first pending screen takes over. */
export const SPLASH_ID = 'mq-brand-splash';

/** The length of the loop. */
export const LOOP_MS = 1200;

/** How long a loader that isn't the splash waits before it shows, so a fast load doesn't flash it. */
const APPEAR_DELAY_MS = 300;

/** The box's widest, in pixels. */
const BOX_PX = 220;

/** The box's width below which the loader draws the edition's symbol rather than its wordmark. */
export const COMPACT_BELOW_PX = 160;

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The DAG's nodes, under a mark of this width and height, in the wordmark's units, with the step
 * each runs at: one, then two, then one.
 */
function dagNodes(mark: BrandMark, { width, height }: { width: number; height: number }) {
  const u = mark.height / 56;
  const cx = width / 2;
  const cy = height + 69 * u;
  const node = (x: number, y: number, step: number) => ({ x: round(x), y: round(y), step });
  // As wide as the mark, or as the DAG under a narrow one
  const half = Math.max(cx, 59 * u);
  return {
    u,
    nodes: [node(cx - 50 * u, cy, 0), node(cx, cy - 22.5 * u, 1), node(cx, cy + 22.5 * u, 1), node(cx + 50 * u, cy, 2)],
    left: round(cx - half),
    width: round(2 * half),
    height: round(cy + 32 * u),
  };
}

/**
 * The loader's SVG: the wordmark, and the DAG under it. With a symbol, a second SVG follows with the
 * symbol in the wordmark's place, its accent in the colour of a node that runs, and the styles
 * show one or the other by the box's width.
 */
export function brandLoaderSvg(mark: BrandMark): string {
  if (!mark.symbol) {
    return loaderSvg(mark, mark, 'mq-brand-loader');
  }
  return loaderSvg(mark, mark, 'mq-brand-loader mq-brand-wide') + loaderSvg(mark, mark.symbol, 'mq-brand-loader mq-brand-compact');
}

function loaderSvg(mark: BrandMark, shown: BrandMark | BrandSymbol, className: string): string {
  const { u, nodes, left, width, height } = dagNodes(mark, shown);
  const [first, top, bottom, last] = nodes as [DagNode, DagNode, DagNode, DagNode];
  const edges = [
    [first, top],
    [first, bottom],
    [top, last],
    [bottom, last],
  ] as const;
  const accent = shown === mark ? 'mq-brand-accent' : 'mq-brand-running';
  const paths = shown.paths
    .map(({ d, accent: isAccent }) => `<path class="${isAccent ? accent : 'mq-brand-ink'}" d="${d}"/>`)
    .join('');
  const lines = edges
    .map(([a, b]) => {
      const d = `M${a.x} ${a.y}L${b.x} ${b.y}`;
      return `<path class="mq-brand-edge" d="${d}"/><path class="mq-brand-pulse mq-brand-step${a.step}" pathLength="1" d="${d}"/>`;
    })
    .join('');
  const circles = nodes
    .map(({ x, y, step }) => `<circle class="mq-brand-node mq-brand-step${step}" cx="${x}" cy="${y}" r="${round(8.75 * u)}"/>`)
    .join('');
  return (
    `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="${left} 0 ${width} ${height}" role="img" aria-label="Loading ${mark.name}">` +
    `<g fill="none" stroke-width="${mark.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${paths}</g>` +
    `<g class="mq-brand-dag" fill="none" stroke-width="${round(3.1 * u)}" stroke-linecap="round">${lines}${circles}</g>` +
    '</svg>'
  );
}

type DagNode = ReturnType<typeof dagNodes>['nodes'][number];

/** The page's splash: the loader over the whole page, until a pending screen or the page replaces it. */
export function brandSplashHtml(mark: BrandMark): string {
  return `<div id="${SPLASH_ID}" class="mq-brand-screen"><div class="mq-brand-box">${brandLoaderSvg(mark)}</div></div>`;
}

/**
 * The compact form's widest, in pixels: the scale the wordmark has in the widest box, so the DAG
 * doesn't grow as the box narrows past COMPACT_BELOW_PX.
 */
const compactPx = (mark: BrandMark, symbol: BrandSymbol) => Math.round((dagNodes(mark, symbol).width * BOX_PX) / dagNodes(mark, mark).width);

const colorVars = (c: BrandColors) =>
  `--mq-brand-background:${c.background};--mq-brand-ink:${c.ink};--mq-brand-accent:${c.accent};--mq-brand-run:${c.run};--mq-brand-idle:${c.idle};`;

/**
 * The loader's styles: its colours in the scheme that `prefers-color-scheme` gives until Mantine
 * sets the app's on the root, its loop, the delay of a `mq-brand-delayed` box, and, with reduced
 * motion, a still DAG that fades gently. A box's `--mq-brand-phase` starts its loop that far in.
 * With a symbol, the box is a container, and one narrower than COMPACT_BELOW_PX draws the symbol.
 */
export function brandLoaderCss(mark: BrandMark): string {
  const { light, dark } = mark.colors;
  const scoped = '.mq-brand-screen,.mq-brand-box';
  // Each step starts a quarter of the loop after the one before, and its pulse a tenth after it. The
  // delays are a loop early, so no part waits before it starts and a phase only moves them on.
  const delay = (ms: number) => `calc(var(--mq-brand-phase, 0ms) + ${ms - LOOP_MS}ms)`;
  const step = (n: number) => delay((n * LOOP_MS) / 4);
  const pulse = (n: number) => delay((n * LOOP_MS) / 4 + LOOP_MS / 10);
  return [
    `${scoped}{${colorVars(light)}}`,
    `@media (prefers-color-scheme: dark){${scoped}{${colorVars(dark)}}}`,
    `:root[data-mantine-color-scheme='light'] :is(${scoped}){${colorVars(light)}}`,
    `:root[data-mantine-color-scheme='dark'] :is(${scoped}){${colorVars(dark)}}`,
    `.mq-brand-screen{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:var(--mq-brand-background)}`,
    `.mq-brand-box{display:flex;align-items:center;justify-content:center;width:min(${BOX_PX}px,60vw,100%)}`,
    `.mq-brand-delayed{animation:mq-brand-appear 150ms ease-out ${APPEAR_DELAY_MS}ms both}`,
    `.mq-brand-loader{display:block;width:100%;height:auto}`,
    ...(mark.symbol
      ? [
          `.mq-brand-box{container-type:inline-size}.mq-brand-compact{display:none}`,
          `@container (width < ${COMPACT_BELOW_PX}px){.mq-brand-wide{display:none}.mq-brand-compact{display:block;width:min(100%,${compactPx(mark, mark.symbol)}px)}}`,
        ]
      : []),
    `.mq-brand-ink{stroke:var(--mq-brand-ink)}.mq-brand-accent{stroke:var(--mq-brand-accent)}`,
    ...(mark.symbol ? [`.mq-brand-running{stroke:var(--mq-brand-run)}`] : []),
    `.mq-brand-edge{stroke:var(--mq-brand-idle)}`,
    `.mq-brand-pulse{stroke:var(--mq-brand-run);stroke-dasharray:0.35 1.4;stroke-dashoffset:0.35;animation:mq-brand-travel ${LOOP_MS}ms linear infinite}`,
    `.mq-brand-node{fill:var(--mq-brand-idle);stroke:none;animation:mq-brand-run ${LOOP_MS}ms ease-in-out infinite}`,
    ...[0, 1, 2].map((n) => `.mq-brand-node.mq-brand-step${n}{animation-delay:${step(n)}}.mq-brand-pulse.mq-brand-step${n}{animation-delay:${pulse(n)}}`),
    `@keyframes mq-brand-appear{from{opacity:0}to{opacity:1}}`,
    `@keyframes mq-brand-travel{0%{stroke-dashoffset:0.35}25%,100%{stroke-dashoffset:-1.05}}`,
    `@keyframes mq-brand-run{0%{fill:var(--mq-brand-idle)}12%{fill:var(--mq-brand-run)}30%,70%{fill:var(--mq-brand-accent)}100%{fill:var(--mq-brand-idle)}}`,
    `@keyframes mq-brand-fade{from{opacity:1}to{opacity:0.55}}`,
    `@media (prefers-reduced-motion: reduce){.mq-brand-node,.mq-brand-pulse{animation:none}.mq-brand-node{fill:var(--mq-brand-accent)}.mq-brand-pulse{stroke:none}` +
      `.mq-brand-dag{animation:mq-brand-fade ${LOOP_MS * 2}ms ease-in-out infinite alternate}.mq-brand-delayed{animation-duration:0ms}}`,
  ].join('');
}

/** How far into its loop the page's splash is, in ms, or undefined when the page has none. */
export function splashPhase(doc: Document = document): number | undefined {
  const splash = doc.getElementById(SPLASH_ID);
  if (!splash) {
    return undefined;
  }
  // Every animation of the splash started at its first style, so any one of them gives the time
  const time = splash.getAnimations?.({ subtree: true }).find((a) => typeof a.currentTime === 'number')?.currentTime;
  return typeof time === 'number' ? Math.round(time % LOOP_MS) : 0;
}

/** Removes the page's splash, if it still has one. */
export function removeSplash(doc: Document = document): void {
  doc.getElementById(SPLASH_ID)?.remove();
}
