// The landing page's sections, under the hero: what a visitor who scrolls learns about the app. The
// build renders them into index.html (vite/landing.ts), and the page's script makes the
// interactive ones live once the visitor scrolls (islands.tsx): each is an Island, which React takes
// over on its own, so the rest stays plain HTML. The markup has no style attribute, which the
// site's policy refuses.
import type { ReactNode } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { ButtonLink } from './components/ButtonLink.tsx';
import { Wordmark } from './components/Logo.tsx';
import { SectionHead } from './components/SectionHead.tsx';
import { Features } from './Features.tsx';
import { ISLANDS, type IslandName } from './island-list.ts';

/** A sample's card: what the gallery shows of it, and its picture. */
export interface LandingSample {
  title: string;
  line: string;
  category: string;
  language: string;
  href: string;
  picture: string;
}

interface Link {
  href: string;
  title: string;
}

export interface LandingProps {
  /** The app's home. */
  app: string;
  /** The samples shown, and how many the gallery has. */
  samples: readonly LandingSample[];
  sampleCount: number;
  /** The footer's links: the site's pages, the legal pages, and the community's, which open in a new tab. */
  pages: readonly Link[];
  legal: readonly Link[];
  community: readonly Link[];
}

/** One interactive section, as React renders it for itself, which it takes over in the browser. */
function Island({ name }: { name: IslandName }) {
  const Section = ISLANDS[name];
  return <div data-island={name} dangerouslySetInnerHTML={{ __html: renderToString(<Section />) }} />;
}

const STACK = ['pandas', 'NumPy', 'SciPy', 'scikit-learn', 'statsmodels', 'SQLite', 'R', 'Jupyter', 'Excel', 'Claude', 'ChatGPT', 'Cursor', 'VS Code', 'GitHub', 'GitLab'];

/** The libraries and tools dagboard.ai works with, as a strip that scrolls by. */
function StackStrip() {
  const names = STACK.map((name) => <li key={name}>{name}</li>);
  return (
    <section className="stack" aria-labelledby="stack-title">
      <div className="container">
        <p className="stack__title" id="stack-title">
          Works with the libraries and tools you already use
        </p>
      </div>
      <div className="stack__track">
        <ul className="stack__list">{names}</ul>
        <ul className="stack__list" aria-hidden="true">
          {names}
        </ul>
      </div>
    </section>
  );
}

function Samples({ samples, count }: { samples: readonly LandingSample[]; count: number }) {
  return (
    <section className="section gallery" id="samples">
      <div className="container">
        <div className="gallery__head">
          <SectionHead eyebrow="Samples" title="Open a working dagboard in one click">
            Every sample opens in the app with its results already there, while Python loads behind it. Change an input, read the bricks, make it yours.
          </SectionHead>
          <ButtonLink href="/samples/" variant="secondary">
            All {String(count)} samples
          </ButtonLink>
        </div>
        <div className="gallery__grid">
          {samples.map((sample) => (
            <a key={sample.href} className="sample-card card card--hover" href={sample.href}>
              <span className="sample-card__art">
                <img src={sample.picture} alt="" width="240" height="100" loading="lazy" />
              </span>
              <span className="sample-card__body">
                <span className="sample-card__meta">
                  {sample.category}
                  <span className={`sample-card__lang${sample.language === 'R' ? ' sample-card__lang--r' : ''}`}>{sample.language}</span>
                </span>
                <span className="sample-card__title">{sample.title}</span>
                <span className="sample-card__line">{sample.line}</span>
              </span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

function FinalCta({ app }: { app: string }) {
  return (
    <section className="cta">
      <div className="container">
        <div className="cta__panel">
          <div className="cta__glow" aria-hidden="true" />
          <div className="cta__grid" aria-hidden="true" />
          <div className="cta__copy">
            <h2>Your next dashboard is one sentence away.</h2>
            <p>No account and nothing to install. Describe what you want, and watch the bricks appear.</p>
            <div className="cta__actions">
              <ButtonLink href={app} variant="light" size="lg">
                Try it now
              </ButtonLink>
              <ButtonLink href="#top" variant="ghost-dark" size="lg" arrow={false}>
                Back to the prompt
              </ButtonLink>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function FooterLinks({ label, links, out = false }: { label: string; links: readonly Link[]; out?: boolean }): ReactNode {
  if (links.length === 0) return null;
  return (
    <nav aria-label={label}>
      <h2>{label}</h2>
      <ul>
        {links.map(({ href, title }) => (
          <li key={href}>
            <a href={href} {...(out && { target: '_blank', rel: 'noopener noreferrer' })}>
              {title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Footer({ pages, legal, community }: Pick<LandingProps, 'pages' | 'legal' | 'community'>) {
  return (
    <footer className="landing-footer">
      <div className="container landing-footer__inner">
        <Wordmark height={24} />
        <FooterLinks label="Product" links={pages} />
        <FooterLinks label="Community" links={community} out />
        <FooterLinks label="Legal" links={legal} />
      </div>
    </footer>
  );
}

/** The sections and the footer, as HTML. */
export function renderLanding({ app, samples, sampleCount, pages, legal, community }: LandingProps): string {
  return renderToStaticMarkup(
    <>
      <div id="more">
        <Island name="how" />
        <StackStrip />
        <Features />
        <Island name="developers" />
        <Samples samples={samples} count={sampleCount} />
        <FinalCta app={app} />
      </div>
      <Footer pages={pages} legal={legal} community={community} />
    </>,
  );
}
