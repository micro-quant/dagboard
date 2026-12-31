// For developers, on a dark band: a brick is a typed function, in Python or R, and an AI client
// reaches dagboard through its MCP server.
import { useState } from 'react';
import { ButtonLink } from './components/ButtonLink.tsx';
import { Code, type Lang } from './components/Code.tsx';
import { Icon, type IconName } from './components/Icon.tsx';
import { tabs } from './components/tabs.ts';
import { MCP_COMMAND, docsUrl } from './links.ts';

const SNIPPETS: Record<'python' | 'r', { file: string; lang: Lang; text: string }> = {
  python: {
    file: 'rolling_mean.py',
    lang: 'python',
    text: `import pandas as pd

def handle(prices: pd.Series, window: int = 20) -> pd.Series:
    """A price series' moving average.

    Args:
        prices: daily closes, indexed by date.
        window: how many days to average, at least 2.
    """
    if window < 2:
        raise ValueError("window must be at least 2")
    return prices.rolling(window).mean()`,
  },
  r: {
    file: 'forecast.R',
    lang: 'r',
    text: `#' Seasonal ARIMA forecast
#'
#' @param sales data.frame Monthly revenue
#' @param horizon integer Months ahead
#' @return data.frame
handle <- function(sales, horizon = 6L) {
  fit <- arima(ts(sales$revenue, frequency = 12),
               order = c(1, 1, 1), seasonal = c(0, 1, 1))
  p <- predict(fit, n.ahead = horizon)
  data.frame(mean = p$pred, se = p$se)
}`,
  },
};

const POINTS: readonly { icon: IconName; title: string; text: string }[] = [
  { icon: 'slider', title: 'Type hints become inputs', text: 'An int gets a number box, a date gets a picker, a list of strings feeds a select.' },
  { icon: 'book', title: 'Docstrings become docs', text: 'People read them when they pick a brick, and the AI reads them to choose one.' },
  { icon: 'table', title: 'Return what you mean', text: 'A DataFrame is a table, a Series is a chart, a TypedDict gives an output per key.' },
  { icon: 'gitBranch', title: 'Version it like code', text: 'Bricks are files. Test them with pytest, review them in a pull request.' },
];

const LANGS = ['python', 'r'] as const;

export function Developers() {
  const [tab, setTab] = useState<'python' | 'r'>('python');
  const [copied, setCopied] = useState(false);
  const t = tabs('dev', LANGS.indexOf(tab), LANGS.length, (i) => setTab(LANGS[i]!));
  const snippet = SNIPPETS[tab];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(MCP_COMMAND);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // The clipboard can be refused; the command stays selectable
    }
  };

  return (
    <section className="section dev on-night" id="developers">
      <div className="dev__glow" aria-hidden="true" />
      <div className="container dev__grid">
        <div className="dev__copy">
          <span className="eyebrow eyebrow--dark">For developers</span>
          <h2>
            A brick is just a function.
            <br />
            <span className="dev__muted">Bring your editor, your tests and your git.</span>
          </h2>
          <ul className="dev__points">
            {POINTS.map((p) => (
              <li key={p.title}>
                <span className="dev__point-icon">
                  <Icon name={p.icon} size={18} />
                </span>
                <span>
                  <b>{p.title}</b>
                  {p.text}
                </span>
              </li>
            ))}
          </ul>
          <div className="dev__actions">
            <ButtonLink href={docsUrl('bricks')} variant="light">
              Write your first brick
            </ButtonLink>
            <ButtonLink href={docsUrl('r-bricks')} variant="ghost-dark" arrow={false}>
              R bricks
            </ButtonLink>
          </div>
        </div>

        <div className="dev__stack">
          <div className="dev__editor">
            <div className="dev__tabs" aria-label="Language" {...t.list}>
              {LANGS.map((id, i) => (
                <button key={id} type="button" className="dev__tab" {...t.tab(i)}>
                  {SNIPPETS[id].file}
                </button>
              ))}
              <span className="dev__lang">{tab === 'python' ? 'Python · Pyodide' : 'R · webR'}</span>
            </div>
            <div {...t.panel}>
              <Code lang={snippet.lang} text={snippet.text} lines className="code--dark" />
            </div>
          </div>

          <div className="dev__mcp">
            <div className="dev__mcp-head">
              <span className="dev__mcp-title">
                <Icon name="plug" size={16} /> Build from your AI client, over MCP
              </span>
              <span className="dev__mcp-clients">Claude · ChatGPT · Cursor · VS Code</span>
            </div>
            <div className="dev__terminal">
              <span className="dev__prompt" aria-hidden="true">
                $
              </span>
              <code tabIndex={0}>{MCP_COMMAND}</code>
              <button type="button" className="dev__copybtn" onClick={copy} aria-label="Copy the command">
                <Icon name={copied ? 'check' : 'copy'} size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
