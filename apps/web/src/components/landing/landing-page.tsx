import Link from 'next/link';
import { ArrowRight, Code, KeyRound, MessageSquare, SquareTerminal } from 'lucide-react';
import { LEGAL_PATHS } from '@/components/legal/legal-page';
import { LOGIN_PATH } from '@/lib/chat-url';
import { CodeSamples } from './code-samples';
import { DataFlowScene } from './data-flow-scene';
import { EndDrawing, HeroDrawing, PATH_ART } from './drawings';
import { SignedInRedirect } from './signed-in-redirect';
import s from './landing.module.css';

const REPO_URL = 'https://github.com/imRahul05/groundly';

const WORKS_WITH = ['Gemini', 'Claude', 'GPT', 'LlamaParse', 'Deepgram', 'MCP clients'] as const;

const PATH_STOPS = [
  {
    art: PATH_ART.upload,
    title: 'Drop in the files you actually use',
    text: 'PDF, Word, CSV, Markdown or plain text, up to 20 MB each. Tables stay whole across page breaks, with their header rows carried along, so a pricing grid reads like a pricing grid.',
    chips: ['LlamaParse v2', 'local fallback parsers', 'tables up to 4,000 chars'],
  },
  {
    art: PATH_ART.versions,
    title: 'New version, no gap',
    text: 'Upload a new version and keep asking. The old one answers until the new one is fully indexed, then one database transaction swaps them. Versions are never mixed, and you can restore an earlier one in a click.',
    chips: ['atomic active flip', 'one-click restore'],
  },
  {
    art: PATH_ART.ask,
    title: 'Ask about one file, or all of them',
    text: 'A focused question takes the short path: plan, search, answer. "Compare all my contracts" reads each document on its own, up to 25 at once, and the arithmetic, totals and dates are done in code, not guessed.',
    chips: ['LangGraph engine', 'Gemini · Claude · GPT'],
  },
  {
    art: PATH_ART.cite,
    title: 'Every claim points to its page',
    text: 'Click a citation and the source opens beside the answer, scrolled to the passage. Hover for a preview. If nothing in your files is strong enough, Groundly says so and spends no model tokens at all.',
    chips: ['page + version + passage', '0 tokens when it abstains'],
  },
  {
    art: PATH_ART.check,
    title: "Checked after it's written",
    text: 'Once an answer is done, Groundly checks each citation against what it actually retrieved and flags numbers or claims it can’t back up. You see verified, partial or ungrounded on every answer.',
    chips: ['citation check', 'number check'],
  },
] as const;

const PROOF = [
  { value: '7', label: 'tables under row-level security', text: "Postgres itself keeps every user's rows apart, even if a query forgets to filter." },
  { value: 'AES-256', label: 'for the model keys you save', text: 'Or keep a key in this tab only. Delete either in one click.' },
  { value: '0', label: 'leftovers after a delete', text: 'Deleting a file, chat or account removes the rows, vectors and stored file for real.' },
] as const;

const FAQ = [
  {
    q: 'Is it free to try?',
    a: 'Yes. Every account starts with a free allowance of 50,000 chat tokens and 200 parsed pages. After that, add your own Gemini, Anthropic or OpenAI key.',
  },
  {
    q: 'Which files work best?',
    a: 'Text-based PDFs, Word files, CSV and Markdown. Scanned PDFs work best with LlamaParse, which reads image-only pages.',
  },
  {
    q: 'Can anyone else see my documents?',
    a: 'No. Each request runs inside your own row-level security scope in Postgres, and stored files sit in private storage under your account.',
  },
  {
    q: 'Can I use it from Claude or Cursor?',
    a: "Yes. Make an access key in Settings and add Groundly's MCP server to your client. It gets tools to list, search and ask your documents.",
  },
  {
    q: "What happens if the answer isn't in my files?",
    a: 'Groundly says so instead of guessing, and stops before calling a model, so it costs nothing.',
  },
] as const;

function Brand() {
  return (
    <a className={s.brand} href="#top">
      <span className={s.mark}>G</span>Groundly
    </a>
  );
}

/** Public landing page at `/`. Signed-in visitors are sent to `/home`. */
export function LandingPage() {
  return (
    <div className={s.root} id="top">
      <SignedInRedirect />

      <header className={s.nav}>
        <div className={s.wrap}>
          <Brand />
          <nav className={s.links} aria-label="Main">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#developers">Developers</a>
            <a href="#privacy">Privacy</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className={s.navEnd}>
            <Link className={`${s.btn} ${s.ghost} ${s.hideSmall}`} href={LOGIN_PATH}>
              Sign in
            </Link>
            <Link className={`${s.btn} ${s.pill}`} href={LOGIN_PATH}>
              Start free
            </Link>
          </div>
        </div>
      </header>

      <main>
        <section className={s.hero}>
          <div className={s.wrap}>
            <h1>Answers you can check, page by page.</h1>
            <p className={s.lede}>
              Groundly reads your contracts, policies and manuals, then answers in plain words with
              citations that open the exact page, version and passage.
            </p>
            <div className={s.ctas}>
              <Link className={`${s.btn} ${s.pill}`} href={LOGIN_PATH}>
                Start free with Google <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <a className={`${s.btn} ${s.ghost}`} href="#how-it-works">
                See how it works
              </a>
            </div>
          </div>
          <HeroDrawing />
        </section>

        <div className={s.works}>
          <div className={s.wrap}>
            <span>Works with</span>
            {WORKS_WITH.map((name) => (
              <span key={name}>{name}</span>
            ))}
          </div>
        </div>

        <section className={s.band}>
          <div className={`${s.wrap} ${s.intro}`}>
            <div>
              <h2>Your documents, not the internet.</h2>
              <p>
                Most AI tools answer from what they remember. Groundly answers only from the files
                you give it, shows where every sentence came from, and tells you plainly when the
                answer isn&apos;t there.
              </p>
              <p>Upload a lease, a security policy or a 200-page manual, and ask the way you&apos;d ask a colleague.</p>
            </div>
            <div className={s.card} aria-label="Example of a cited answer">
              <div className={s.question}>
                <MessageSquare className={s.icon24} aria-hidden="true" />
                What service credit applies if uptime drops to 99.4%?
              </div>
              <p className={s.answer}>
                Monthly uptime between 99.0% and 99.9% gives a 10% service credit
                <sup className={s.cite}>1</sup>, capped at 30% of the monthly fee
                <sup className={s.cite}>2</sup>.
              </p>
              <div className={s.sources}>
                <span>[1] Enterprise MSA v2 · p.14 · § 6.2</span>
                <span>[2] p.15 · § 6.4</span>
                <span className={s.checked}>Checked: verified</span>
              </div>
              <p className={s.sample}>Sample document</p>
            </div>
          </div>
        </section>

        <section className={`${s.band} ${s.flush}`} id="features">
          <div className={s.wrap}>
            <div className={s.center}>
              <h2>The path from file to answer</h2>
              <p>Five stops, each one there so you can trust what comes out the other end.</p>
            </div>
            <div className={s.path}>
              <svg className={s.pathTrail} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path
                  vectorEffect="non-scaling-stroke"
                  d="M50 2 C 80 10, 80 18, 50 22 S 20 34, 50 42 S 80 54, 50 62 S 20 74, 50 82 S 80 94, 50 99"
                />
              </svg>
              {PATH_STOPS.map((stop) => (
                <div key={stop.title} className={s.row}>
                  <div className={s.art}>{stop.art}</div>
                  <div>
                    <h3>{stop.title}</h3>
                    <p>{stop.text}</p>
                    <div className={s.chips}>
                      {stop.chips.map((chip) => (
                        <span key={chip}>{chip}</span>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className={`${s.band} ${s.archBand}`} id="how-it-works">
          <div className={s.wrap}>
            <div className={s.center}>
              <h2>How your data moves through Groundly</h2>
              <p>
                Follow your data from you, through every part of Groundly, and back. Pick a path to
                watch a question come back as a cited answer, or a file become a live version.
              </p>
            </div>
            <DataFlowScene />
          </div>
        </section>

        <section className={s.band} id="developers">
          <div className={`${s.wrap} ${s.dev}`}>
            <div>
              <h2>Use your documents from anywhere</h2>
              <p>
                The same engine that answers in the app answers your scripts and your AI assistant,
                with the same citations and the same checks.
              </p>
              <ul>
                <li>
                  <Code className={s.icon24} aria-hidden="true" />
                  <span>
                    <b>/v1 API.</b> List documents, search passages or get a cited answer as JSON or a
                    live stream.
                  </span>
                </li>
                <li>
                  <SquareTerminal className={s.icon24} aria-hidden="true" />
                  <span>
                    <b>MCP server.</b> Connect Claude, Cursor or ChatGPT and they get list, search and
                    ask tools.
                  </span>
                </li>
                <li>
                  <KeyRound className={s.icon24} aria-hidden="true" />
                  <span>
                    <b>Access keys.</b> Scoped to read or ask, limited to some documents if you like,
                    stored only as a hash, revoked in one click.
                  </span>
                </li>
              </ul>
            </div>
            <CodeSamples />
          </div>
        </section>

        <section className={`${s.band} ${s.flush}`} id="privacy">
          <div className={s.wrap}>
            <div className={s.center}>
              <h2>Private by design, not by promise</h2>
            </div>
            <div className={s.proof}>
              {PROOF.map((item) => (
                <div key={item.label}>
                  <strong>{item.value}</strong>
                  <b>{item.label}</b>
                  <p>{item.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className={`${s.band} ${s.flush}`} id="faq">
          <div className={`${s.wrap} ${s.faq}`}>
            <div className={s.center}>
              <h2>Questions people ask</h2>
            </div>
            {FAQ.map((item) => (
              <details key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={`${s.band} ${s.end}`}>
          <div className={s.wrap}>
            <h2>Bring your documents. Get answers you can check.</h2>
            <div className={s.ctas}>
              <Link className={`${s.btn} ${s.pill}`} href={LOGIN_PATH}>
                Start free with Google
              </Link>
            </div>
            <EndDrawing />
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <div className={s.wrap}>
          <Brand />
          <span>© {new Date().getFullYear()} Groundly</span>
          <nav aria-label="Footer">
            <Link href="/updates">Updates</Link>
            <Link href={LEGAL_PATHS.TERMS}>Terms</Link>
            <Link href={LEGAL_PATHS.PRIVACY}>Privacy</Link>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            <Link href={LOGIN_PATH}>Sign in</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
