// How a dagboard comes to be, in the app's own four steps. The steps advance by themselves while
// the section is on screen, with a bar filling under the current one; choosing a step stops that.
import { useEffect, useRef, useState } from 'react';
import { SectionHead } from './components/SectionHead.tsx';
import { Code } from './components/Code.tsx';
import { Icon } from './components/Icon.tsx';
import { tabs } from './components/tabs.ts';

const STEPS = [
  { title: 'Describe it', text: 'Say what you want, or drop in a notebook, spreadsheet or script.' },
  { title: 'Make the bricks', text: 'AI creates only the bricks you need, reusing the library, or you write them in Python and R.' },
  { title: 'Assemble the app', text: 'Put the bricks together into an app, with inputs, tables and charts.' },
  { title: 'Play with it', text: 'Change an input, and only what depends on it runs again.' },
] as const;

/** How long each step shows, in ms, which .how__progress's animation takes too. */
const DWELL = 6500;

export function HowItWorks() {
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);
  const [inView, setInView] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting ?? false), { threshold: 0.35 });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!auto || !inView || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setTimeout(() => setActive((a) => (a + 1) % STEPS.length), DWELL);
    return () => window.clearTimeout(t);
  }, [active, auto, inView]);

  /** Shows step `i`, and stops the steps advancing on their own. */
  const choose = (i: number) => {
    setActive(i);
    setAuto(false);
  };

  const t = tabs('how', active, STEPS.length, choose);

  return (
    <section className="section how" id="how-it-works" ref={ref}>
      <div className="container">
        <SectionHead eyebrow="How it works" title="From a sentence to a live app in four steps">
          A dagboard is a dashboard built from bricks: inputs, small functions and charts, wired into a graph you can read.
        </SectionHead>
        <div className="how__grid">
          <div className="how__steps" aria-label="Steps" aria-orientation="vertical" {...t.list}>
            {STEPS.map((step, i) => (
              <button
                key={step.title}
                type="button"
                {...t.tab(i)}
                className={`how__step${active === i ? ' is-active' : ''}`}
              >
                <span className="how__num">{String(i + 1).padStart(2, '0')}</span>
                <span className="how__copy">
                  <span className="how__title">{step.title}</span>
                  <span className="how__text">{step.text}</span>
                </span>
                {active === i && auto && inView && <span className="how__progress" key={`p-${active}`} />}
              </button>
            ))}
          </div>
          <div className="how__stage" {...t.panel}>
            <div className="how__visual" key={active}>
              {active === 0 && <Describe />}
              {active === 1 && <Bricks />}
              {active === 2 && <Assemble />}
              {active === 3 && <Play />}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Describe() {
  return (
    <div className="v-describe">
      <div className="v-prompt">
        <p>
          Track our three regions’ revenue, forecast the next six months, and let me try a price change
          <span className="v-caret" aria-hidden="true" />
        </p>
        <div className="v-prompt__foot">
          <span className="v-attach">
            <Icon name="file" size={14} /> sales_2025.ipynb
          </span>
          <span className="v-attach">
            <Icon name="table" size={14} /> Q3 plan.xlsx
          </span>
          <span className="v-send" aria-hidden="true">
            <Icon name="arrowRight" size={16} strokeWidth={2.2} />
          </span>
        </div>
      </div>
      <div className="v-suggest">
        {['Chart the CO₂ at Mauna Loa, with its yearly trend', 'Load my positions from a CSV and show their P&L', 'Run a SQL query on the sample sales data'].map((s) => (
          <span key={s} className="v-suggest__chip">
            <Icon name="sparkles" size={13} /> {s}
          </span>
        ))}
      </div>
    </div>
  );
}

const WHAT_IF = `import pandas as pd

def handle(forecast: pd.DataFrame,
           price_change: float = 0.0) -> pd.DataFrame:
    """Revenue under a price change.

    Args:
        price_change: in percent, from -15 to 15.
    """
    factor = (1 + price_change / 100) ** 0.45
    return forecast * factor`;

function Bricks() {
  return (
    <div className="v-bricks">
      <div className="v-code">
        <div className="v-code__bar">
          <span className="v-code__tab is-active">what_if.py</span>
          <span className="v-code__tab">forecast.R</span>
          <span className="v-code__lang">Python</span>
        </div>
        <Code lang="python" lines text={WHAT_IF} />
      </div>
      <ul className="v-bricklist">
        <li>
          <span className="v-tag v-tag--new">New</span> what_if <em>Python</em>
        </li>
        <li>
          <span className="v-tag v-tag--new">New</span> by_region <em>Python</em>
        </li>
        <li>
          <span className="v-tag">Library</span> forecast <em>R</em>
        </li>
        <li>
          <span className="v-tag">Library</span> read_csv <em>Python</em>
        </li>
      </ul>
    </div>
  );
}

function Assemble() {
  return (
    <div className="v-assemble">
      <div className="v-cell v-cell--input">
        <span className="v-cell__label">Region</span>
        <span className="v-select">
          All regions <Icon name="chevronDown" size={14} />
        </span>
      </div>
      <div className="v-cell v-cell--input">
        <span className="v-cell__label">Price change</span>
        <span className="v-range">
          <i />
        </span>
      </div>
      <div className="v-cell v-cell--kpi">
        <span className="v-cell__label">Forecast</span>
        <b>£3.47M</b>
      </div>
      <div className="v-cell v-cell--chart">
        <span className="v-cell__label">Revenue by month</span>
        <svg viewBox="0 0 300 90" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 70L25 62L50 66L75 50L100 54L125 40L150 46L175 30L200 34" fill="none" stroke="var(--ink-700)" strokeWidth="2" />
          <path d="M200 34L225 26L250 30L275 18L300 14" fill="none" stroke="var(--teal-500)" strokeWidth="2.4" strokeDasharray="6 4" />
        </svg>
      </div>
      <div className="v-cell v-cell--table">
        <span className="v-cell__label">By region</span>
        {['EMEA', 'Americas', 'APAC'].map((r, i) => (
          <span key={r} className="v-row">
            {r}
            <b>£{[1.12, 1.58, 0.77][i]}M</b>
          </span>
        ))}
      </div>
      <div className="v-cell v-cell--drop" aria-hidden="true">
        <Icon name="plus" size={18} /> Drop a widget
      </div>
    </div>
  );
}

function Play() {
  return (
    <div className="v-play">
      <svg viewBox="0 0 360 170" aria-hidden="true">
        <g fill="none" strokeWidth="2">
          <path d="M70 35C100 35 100 85 130 85" stroke="var(--ink-200)" />
          <path d="M70 85H130" stroke="var(--ink-200)" />
          <path d="M190 85H220" stroke="var(--ink-200)" />
          <path d="M70 140C140 140 160 110 220 110" stroke="var(--amber-400)" strokeDasharray="5 6" className="v-play__flow" />
          <path d="M280 100C300 100 300 60 320 60" stroke="var(--amber-400)" strokeDasharray="5 6" className="v-play__flow" />
          <path d="M280 110C300 110 300 140 320 140" stroke="var(--amber-400)" strokeDasharray="5 6" className="v-play__flow" />
        </g>
        {[
          { x: 10, y: 22, c: 'cached' },
          { x: 10, y: 72, c: 'cached' },
          { x: 10, y: 127, c: 'hot' },
          { x: 130, y: 72, c: 'cached' },
          { x: 220, y: 90, c: 'run' },
          { x: 320, y: 44, c: 'run', w: 34 },
          { x: 320, y: 124, c: 'run', w: 34 },
        ].map((n, i) => (
          <rect key={i} x={n.x} y={n.y} width={n.w ?? 60} height="28" rx="8" className={`v-play__node v-play__node--${n.c}`} />
        ))}
      </svg>
      <div className="v-play__stat">
        <span>
          <i className="dot dot--running" /> 3 of 8 bricks re-ran
        </span>
        <span>
          <i className="dot dot--cached" /> 5 kept their results
        </span>
      </div>
    </div>
  );
}
