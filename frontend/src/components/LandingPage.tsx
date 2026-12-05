import { useEffect, useRef, useState } from 'react';
import { Brand, Icon } from './Icon';
import { usePrefersReducedMotion } from '../lib/hooks';

import { SignalVisual } from './SignalVisual';

const signals = [
  {
    icon: 'eye' as const,
    label: 'Eye openness',
    description:
      'Follow eye-aspect ratio when a landmark detector is available.',
    detail: 'EYE & BLINK SIGNALS',
  },
  {
    icon: 'scan' as const,
    label: 'Facial activity',
    description:
      'See the classifier’s microsleep and yawning probabilities in context.',
    detail: 'VISUAL CLASSIFICATION',
  },
  {
    icon: 'activity' as const,
    label: 'Patterns over time',
    description: 'Compare incoming risk with the smoothed fatigue signal.',
    detail: 'SESSION TIMELINE',
  },
];
const workflow = [
  {
    icon: 'camera' as const,
    title: 'Connect your input.',
    body: 'Start your camera, or choose demo mode to explore synthetic signals.',
  },
  {
    icon: 'spark' as const,
    title: 'Understand the assessment.',
    body: 'See risk, signal quality, and the findings behind each assessment.',
  },
  {
    icon: 'shield' as const,
    title: 'Keep the context.',
    body: 'Review suggested actions and export your session for a closer look.',
  },
];
const questions = [
  [
    'Can I explore without a camera?',
    'Yes. Choose Demo mode in the workspace. A vision service running in stub mode produces clearly labelled synthetic readings.',
  ],
  [
    'How do I know where a reading comes from?',
    'Readings distinguish measured, synthetic, estimated, and unavailable data. Camera access alone does not establish that a measurement is valid.',
  ],
  [
    'Is Vigil a medical or driving safety device?',
    'Vigil is a research prototype, not a clinically validated medical or safety device. Never rely on it alone for driving or safety decisions.',
  ],
  [
    'Can I save a session?',
    'Export your current readings and completed explanations as JSON from Sessions. Saved history is available when the backend persistence service is configured.',
  ],
];

function WorkspacePreview({ onLaunch }: { onLaunch: () => void }) {
  const [tab, setTab] = useState<'overview' | 'explanation'>('overview');
  return (
    <div className="product-preview">
      <div className="preview-top">
        <span className="preview-wordmark">
          vigil<span>.</span>
        </span>
        <span className="preview-example">Illustrative demo</span>
        <Icon name="grid" size={17} />
      </div>
      <div className="preview-navigation">
        <button
          onClick={() => setTab('overview')}
          className={tab === 'overview' ? 'selected' : ''}
          aria-pressed={tab === 'overview'}
        >
          <Icon name="activity" size={15} />
          Overview
        </button>
        <button
          onClick={() => setTab('explanation')}
          className={tab === 'explanation' ? 'selected' : ''}
          aria-pressed={tab === 'explanation'}
        >
          <Icon name="spark" size={15} />
          Explanation
        </button>
      </div>
      {tab === 'overview' ? (
        <div className="preview-body" key="overview">
          <div className="preview-assessment">
            <div>
              <span className="site-meta">FATIGUE INDICATOR</span>
              <div className="preview-score">
                18<span>%</span>
              </div>
              <span className="preview-risk">Low · synthetic example</span>
            </div>
            <div className="preview-orbit">
              <svg viewBox="0 0 130 130" fill="none" aria-hidden="true">
                <circle
                  cx="65"
                  cy="65"
                  r="54"
                  stroke="#202f4e"
                  strokeWidth="4"
                />
                <circle
                  cx="65"
                  cy="65"
                  r="54"
                  stroke="#9ecaff"
                  strokeWidth="4"
                  strokeDasharray="61 340"
                  strokeLinecap="round"
                  transform="rotate(-90 65 65)"
                />
              </svg>
              <Icon name="eye" size={32} />
            </div>
          </div>
          <div className="preview-signal-row">
            <div>
              <span>Eye openness</span>
              <strong>0.29</strong>
            </div>
            <div>
              <span>Microsleep</span>
              <strong>
                3<span>%</span>
              </strong>
            </div>
            <div>
              <span>Yawning</span>
              <strong>
                4<span>%</span>
              </strong>
            </div>
          </div>
          <div className="preview-chart">
            <div>
              <span>Risk over time</span>
              <span>Example data</span>
            </div>
            <svg
              viewBox="0 0 500 110"
              preserveAspectRatio="none"
              role="img"
              aria-label="Illustrative risk timeline"
            >
              <defs>
                <linearGradient
                  id="preview-chart-fill"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop stopColor="#679bff" stopOpacity=".16" />
                  <stop offset="1" stopColor="#679bff" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M0 30H500M0 65H500M0 100H500"
                stroke="#1b2b48"
                strokeWidth="1"
              />
              <path
                d="M0 83C30 83 28 63 55 69S94 88 120 71 150 75 175 61 215 79 245 66 280 70 310 55 340 63 375 48 405 59 440 43 470 56 500 42V110H0Z"
                fill="url(#preview-chart-fill)"
              />
              <path
                d="M0 83C30 83 28 63 55 69S94 88 120 71 150 75 175 61 215 79 245 66 280 70 310 55 340 63 375 48 405 59 440 43 470 56 500 42"
                fill="none"
                stroke="#9ecaff"
                strokeWidth="2"
              />
            </svg>
          </div>
        </div>
      ) : (
        <div className="preview-body preview-explanation" key="explanation">
          <span className="site-meta">BEHIND THE ASSESSMENT</span>
          <Icon name="spark" size={32} />
          <h3>
            A reason behind
            <br />
            every assessment.
          </h3>
          <p>
            Contributing signals, confidence, and data quality sit alongside the
            risk indicator.
          </p>
          <div className="preview-finding">
            <Icon name="check" size={16} />
            <span>Signal provenance stays visible</span>
          </div>
          <div className="preview-finding">
            <Icon name="check" size={16} />
            <span>Completed explanations stay in your session</span>
          </div>
        </div>
      )}
      <div className="preview-bottom">
        <span>Example view · no live readings</span>
        <button onClick={onLaunch}>
          Open workspace
          <Icon name="grid" size={14} />
        </button>
      </div>
    </div>
  );
}

export function LandingPage({
  onLaunch,
}: {
  onLaunch: (view?: 'overview' | 'history') => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [motionPaused, setMotionPaused] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (
      reducedMotion ||
      !page.current ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    const elements = Array.from(
      page.current.querySelectorAll<HTMLElement>('[data-reveal]'),
    );
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('revealed');
            observer.unobserve(entry.target);
          }
        }),
      { threshold: 0.12 },
    );
    elements.forEach((element) => {
      element.classList.add('reveal-pending');
      observer.observe(element);
    });
    return () => {
      observer.disconnect();
      elements.forEach((element) => element.classList.remove('reveal-pending'));
    };
  }, [reducedMotion]);
  const home = () =>
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
  return (
    <div className="vigil-site" ref={page} data-motion-paused={motionPaused}>
      <a className="skip-link" href="#landing-main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="site-container site-header-inner">
          <Brand onClick={home} />
          <button
            className="site-menu-toggle"
            aria-controls="site-navigation"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Icon name={menuOpen ? 'close' : 'menu'} />
          </button>
          <nav
            id="site-navigation"
            className={menuOpen ? 'open' : ''}
            aria-label="Main navigation"
          >
            <a href="#platform" onClick={() => setMenuOpen(false)}>
              Platform
            </a>
            <a href="#signals" onClick={() => setMenuOpen(false)}>
              Signals
            </a>
            <a href="#how-it-works" onClick={() => setMenuOpen(false)}>
              How it works
            </a>
            <button
              className="site-button site-button-small"
              onClick={() => onLaunch('overview')}
            >
              Open workspace
              <Icon name="grid" size={15} />
            </button>
          </nav>
        </div>
      </header>
      <main id="landing-main">
        <section
          className="site-hero site-container"
          aria-labelledby="hero-title"
        >
          <div className="site-hero-copy">
            <span className="site-eyebrow">
              <span />
              CLARITY IN EVERY SIGNAL
            </span>
            <h1 id="hero-title">
              Attention,
              <br />
              <span>understood.</span>
            </h1>
            <p>
              Understand the visual signs of fatigue through clear signals,
              explainable assessments, and a little more awareness.
            </p>
            <div className="site-hero-actions">
              <button
                className="site-button site-button-primary"
                onClick={() => onLaunch('overview')}
              >
                Start your session
                <Icon name="scan" size={18} />
              </button>
              <a className="site-explore" href="#platform">
                Explore the platform
                <Icon name="grid" size={16} />
              </a>
            </div>
            <div className="site-hero-note">
              <Icon name="shield" size={15} />
              <span>Camera or demo mode. No wearable required.</span>
            </div>
            <a className="site-scroll-cue" href="#platform">
              <span className="scroll-mouse">
                <i />
              </span>
              There’s more to the picture
            </a>
          </div>
          <SignalVisual
            paused={motionPaused}
            reducedMotion={reducedMotion}
            onToggle={() => setMotionPaused((value) => !value)}
          />
        </section>
        <div className="site-value-strip">
          <div className="site-container site-value-grid">
            <div>
              <Icon name="camera" />
              <span>Camera-based input</span>
            </div>
            <div>
              <Icon name="spark" />
              <span>Explainable assessments</span>
            </div>
            <div>
              <Icon name="shield" />
              <span>Transparent signal sources</span>
            </div>
          </div>
        </div>

        <section
          className="site-platform site-container site-section"
          id="platform"
          aria-labelledby="platform-title"
        >
          <div className="site-platform-copy" data-reveal>
            <span className="site-eyebrow">YOUR ATTENTION WORKSPACE</span>
            <h2 id="platform-title">
              The whole picture.
              <br />
              <span>A clearer perspective.</span>
            </h2>
            <p>
              Keep risk, visual signals, and the reasoning behind them in one
              focused view.
            </p>
            <ul className="site-check-list">
              <li>
                <Icon name="check" size={16} />A timeline that puts each reading
                in context
              </li>
              <li>
                <Icon name="check" size={16} />
                Findings alongside the risk assessment
              </li>
              <li>
                <Icon name="check" size={16} />
                Measured and synthetic data clearly identified
              </li>
            </ul>
            <button
              className="site-text-button"
              onClick={() => onLaunch('overview')}
            >
              Explore your workspace
              <Icon name="grid" size={16} />
            </button>
          </div>
          <div data-reveal>
            <WorkspacePreview onLaunch={() => onLaunch('overview')} />
          </div>
        </section>

        <section
          className="site-signals site-container site-section"
          id="signals"
          aria-labelledby="signals-title"
        >
          <div className="site-section-heading" data-reveal>
            <div>
              <span className="site-eyebrow">THE SIGNALS THAT MATTER</span>
              <h2 id="signals-title">
                Small details.
                <br />
                <span>A more informed view.</span>
              </h2>
            </div>
            <p>
              Useful signals, with their source and
              <br className="desktop-break" /> availability kept in view.
            </p>
          </div>
          <div className="site-signals-grid">
            {signals.map((signal, index) => (
              <article
                className="site-signal-card"
                data-reveal
                key={signal.label}
              >
                <div
                  className={`signal-visual signal-visual-${index}`}
                  aria-hidden="true"
                >
                  {index === 0 ? (
                    <svg viewBox="0 0 280 120" fill="none">
                      <ellipse
                        cx="140"
                        cy="60"
                        rx="79"
                        ry="33"
                        stroke="#80afff"
                        strokeWidth="1"
                      />
                      <path
                        d="M40 60q100-93 200 0-100 93-200 0Z"
                        stroke="#b5d5ff"
                        strokeWidth="1.3"
                      />
                      <circle cx="140" cy="60" r="20" stroke="#b5d5ff" />
                      <circle cx="140" cy="60" r="6" fill="#a4cbff" />
                      <path
                        d="M140 10V0M140 120v-10M28 60H15M265 60h-13"
                        stroke="#445a84"
                      />
                    </svg>
                  ) : index === 1 ? (
                    <div className="facial-activity-glyph">
                      <Icon name="scan" size={74} />
                      <div>
                        <i />
                        <i />
                        <i />
                        <i />
                        <i />
                      </div>
                    </div>
                  ) : (
                    <svg viewBox="0 0 280 120" fill="none">
                      <path d="M0 35H280M0 70H280M0 105H280" stroke="#1f304d" />
                      <path
                        d="M0 82C20 82 20 47 40 55S75 83 100 59 137 45 153 57 187 29 210 40 247 14 280 29"
                        stroke="#9fcaff"
                        strokeWidth="1.7"
                      />
                      <path
                        d="M0 91C28 91 34 75 60 76S100 69 120 67 154 63 180 55 218 49 240 42 264 42 280 38"
                        stroke="#ae98e9"
                        strokeDasharray="4 5"
                      />
                    </svg>
                  )}
                </div>
                <span className="site-meta">{signal.detail}</span>
                <h3>
                  <Icon name={signal.icon} size={20} />
                  {signal.label}
                </h3>
                <p>{signal.description}</p>
              </article>
            ))}
          </div>
        </section>

        <section
          className="site-workflow"
          id="how-it-works"
          aria-labelledby="workflow-title"
        >
          <div className="site-container site-section">
            <div className="site-section-heading" data-reveal>
              <div>
                <span className="site-eyebrow">
                  FROM INPUT TO UNDERSTANDING
                </span>
                <h2 id="workflow-title">
                  A simple flow.
                  <br />
                  <span>More useful context.</span>
                </h2>
              </div>
              <a className="site-explore" href="#questions">
                A few things to know
                <Icon name="shield" size={17} />
              </a>
            </div>
            <div className="site-workflow-grid">
              {workflow.map((step) => (
                <article key={step.title} data-reveal>
                  <span className="workflow-icon">
                    <Icon name={step.icon} size={25} />
                  </span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          className="site-questions site-container site-section"
          id="questions"
          aria-labelledby="questions-title"
        >
          <div data-reveal>
            <span className="site-eyebrow">A FEW THINGS TO KNOW</span>
            <h2 id="questions-title">
              Clear signals.
              <br />
              <span>Honest limits.</span>
            </h2>
            <p>
              A research tool for understanding indicators of fatigue. Human
              judgment stays essential.
            </p>
          </div>
          <div className="site-faq" data-reveal>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <span aria-hidden="true">+</span>
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section
          className="site-final-cta site-container"
          aria-labelledby="cta-title"
          data-reveal
        >
          <div>
            <span className="site-eyebrow">A LITTLE MORE AWARENESS</span>
            <h2 id="cta-title">Take a clearer look.</h2>
            <p>Choose your input. Understand the signals. Keep the context.</p>
          </div>
          <button
            className="site-button site-button-primary"
            onClick={() => onLaunch('overview')}
          >
            Enter your workspace
            <Icon name="grid" size={18} />
          </button>
        </section>
      </main>
      <footer className="site-footer site-container">
        <div className="site-footer-brand">
          <Brand onClick={home} />
          <span>Attention intelligence.</span>
        </div>
        <nav aria-label="Footer navigation">
          <button onClick={() => onLaunch('history')}>Sessions</button>
          <a href="#questions">Research & scope</a>
          <a href="#signals">The signals</a>
        </nav>
        <p>
          Research prototype. Not a medical device or a substitute for safe
          driving decisions.
        </p>
      </footer>
    </div>
  );
}
