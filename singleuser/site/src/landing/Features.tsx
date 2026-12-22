// What makes a dagboard different, as a bento of cards, each with a small picture of the idea.
import { SectionHead } from './components/SectionHead.tsx';
import { Icon, type IconName } from './components/Icon.tsx';
import { docsUrl } from './links.ts';

export function Features() {
  return (
    <section className="section section--subtle features" id="features">
      <div className="container">
        <SectionHead eyebrow="Why dagboard" title="Everything a notebook can’t do, nothing a server has to">
          A dagboard is an app your colleagues can use, made of code you can read, running on the machine in front of them.
        </SectionHead>

        <div className="bento">
          <article className="bento__card bento__card--local">
            <CardHead icon="browser" title="Runs entirely in your browser">
              Python runs in Pyodide and R in webR, both in WebAssembly. Your workspace lives in your browser’s storage. There’s no server to sign up for, pay for or
              trust.
            </CardHead>
            <LocalArt />
          </article>

          <article className="bento__card">
            <CardHead icon="code" title="Python and R in one graph">
              Clean in pandas, model in R, chart in Python. Tables cross between the languages as tables.
            </CardHead>
            <div className="art-langs" aria-hidden="true">
              <span className="art-langs__chip art-langs__chip--py">clean.py</span>
              <span className="art-langs__wire" />
              <span className="art-langs__chip art-langs__chip--r">model.R</span>
              <span className="art-langs__wire" />
              <span className="art-langs__chip art-langs__chip--py">chart.py</span>
            </div>
          </article>

          <article className="bento__card">
            <CardHead icon="zap" title="Only what changed runs again">
              Change an input and the bricks downstream of it run. The rest keep their last result.
            </CardHead>
            <div className="art-rerun" aria-hidden="true">
              {['cached', 'cached', 'run', 'cached', 'run', 'run'].map((c, i) => (
                <span key={i} className={`art-rerun__cell art-rerun__cell--${c}`} />
              ))}
            </div>
          </article>

          <article className="bento__card bento__card--wide">
            <CardHead icon="gitBranch" title="Share with a link, not a server">
              Keep dagboards in a git repo or a shared folder. A link opens one straight from the repo, in a sandbox that can’t touch the reader’s own workspace.
            </CardHead>
            <div className="art-share" aria-hidden="true">
              <span className="art-share__url">
                <Icon name="link" size={14} /> dagboard.ai/open?src=git:github.com/acme/forecasts
              </span>
              <span className="art-share__badge">
                <Icon name="shield" size={14} /> Opens in a sandbox
              </span>
            </div>
          </article>

          <article className="bento__card">
            <CardHead icon="wifiOff" title="Works offline">
              Once loaded, the app and its Python runtime are cached. Build on a train, present on a plane.
            </CardHead>
            <div className="art-offline" aria-hidden="true">
              <span className="art-offline__toggle">
                <i />
              </span>
              <span>Offline</span>
              <span className="art-offline__ok">
                <Icon name="check" size={14} strokeWidth={2.4} /> Still computing
              </span>
            </div>
          </article>

          <article className="bento__card">
            <CardHead icon="file" title="Bring your notebook">
              Drop in a notebook, a script or a spreadsheet. It becomes bricks you can read, with its hard-coded values as inputs.
            </CardHead>
            <div className="art-convert" aria-hidden="true">
              <span className="art-convert__file">.ipynb</span>
              <span className="art-convert__file">.xlsx</span>
              <span className="art-convert__file">.py</span>
              <Icon name="arrowRight" size={18} />
              <span className="art-convert__brick">ƒ</span>
            </div>
          </article>

          <article className="bento__card bento__card--wide bento__card--ai">
            <CardHead icon="sparkles" title="AI that writes only what you need">
              The assistant reuses the standard library’s bricks and writes the rest. Use your own key from Anthropic, OpenAI, Google or xAI.
            </CardHead>
            <div className="art-ai" aria-hidden="true">
              <span className="art-ai__row">
                <i className="art-ai__dot art-ai__dot--lib" /> 4 bricks from the library
              </span>
              <span className="art-ai__row">
                <i className="art-ai__dot art-ai__dot--new" /> 2 bricks written for you
              </span>
              <span className="art-ai__bar">
                <i />
              </span>
            </div>
          </article>
        </div>

        <p className="features__more">
          <a className="link-arrow" href={docsUrl('getting-started')}>
            Read the getting-started guide <Icon name="arrowRight" size={14} />
          </a>
        </p>
      </div>
    </section>
  );
}

function CardHead({ icon, title, children }: { icon: IconName; title: string; children: string }) {
  return (
    <div className="bento__head">
      <span className="bento__icon">
        <Icon name={icon} size={18} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}

/** The browser, with what lives inside it, and the server that isn't there. */
function LocalArt() {
  return (
    <div className="art-local" aria-hidden="true">
      <div className="art-local__browser">
        <div className="art-local__bar">
          <i />
          <i />
          <i />
          <span>dagboard.ai</span>
        </div>
        <div className="art-local__grid">
          <div className="art-local__box art-local__box--store">
            <Icon name="layers" size={16} />
            <b>Your workspace</b>
            <span>IndexedDB, on this device</span>
          </div>
          <div className="art-local__box art-local__box--sandbox">
            <Icon name="shield" size={16} />
            <b>Sandboxed bricks</b>
            <span>Python · Pyodide &nbsp; R · webR</span>
          </div>
          <div className="art-local__box art-local__box--ai">
            <Icon name="lock" size={16} />
            <b>Your AI key</b>
            <span>stays in your browser</span>
          </div>
        </div>
        <div className="art-local__net">
          <span>Your data sent to a server</span>
          <i />
          <b>0 bytes</b>
        </div>
      </div>
      <div className="art-local__server">
        <Icon name="cpu" size={18} />
        <span>No server</span>
      </div>
    </div>
  );
}
