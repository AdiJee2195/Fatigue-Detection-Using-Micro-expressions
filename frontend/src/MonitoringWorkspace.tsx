/**
 * Modernized Operator Fatigue Monitoring Platform Shell.
 *
 * Responsibilities:
 *   - Orchestrates multi-tab views: Overview, Live Monitoring, Session History,
 *     AI Insights, System Health, and Settings.
 *   - Manages per-tab isolated session ID persistence via `sessionStorage` (preventing
 *     multi-tab 1008 collision).
 *   - Manages Dark / Light theme toggle with root DOM synchronization.
 *   - Manages audible risk alert notifications.
 *   - Zero fake metrics: transparent provenance across all views.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeSessionId } from './lib/sessionId';

import { CameraPanel } from './components/CameraPanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { Disclaimer } from './components/Disclaimer';
import { ExplainabilityPanel } from './components/ExplainabilityPanel';
import { NarrativePanel } from './components/NarrativePanel';
import { Notice } from './components/primitives';
import { RiskPanel } from './components/RiskPanel';
import { RiskTimeline } from './components/RiskTimeline';
import { StatusHeader } from './components/StatusHeader';
import { TelemetryPanel } from './components/TelemetryPanel';
import { NavigationTabs, type TabId } from './components/NavigationTabs';
import { OverviewView } from './components/OverviewView';
import { SessionHistoryView } from './components/SessionHistoryView';
import { SystemHealthView } from './components/SystemHealthView';
import { SettingsView } from './components/SettingsView';

import {
  CameraController,
  DEFAULT_CAPTURE,
  createPlaceholderFrame,
  type CameraStatus,
} from './lib/frameSource';
import { base64ToBinaryFrame } from './lib/binaryFrame';
import {
  DEFAULT_GATEWAY_WS,
  buildSessionUrl,
  httpBaseFromWsUrl,
} from './lib/gatewayApi';
import { useNow, useRate } from './lib/hooks';
import {
  findSessionMetrics,
  useFatigueSession,
  useGatewayDiagnostics,
} from './lib/useFatigueSession';
import { asVisionMode, type FrameSource, type VisionMode } from './types';

const SESSION_STORAGE_KEY = 'fatigue.sessionId';
const THEME_STORAGE_KEY = 'fatigue.theme';
const AUDIO_STORAGE_KEY = 'fatigue.audioAlerts';

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function boundedNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= min && value <= max
    ? value
    : fallback;
}

const DEFAULT_FPS = positiveInt(import.meta.env.VITE_CAPTURE_FPS, 15);

const CAPTURE = {
  maxWidth: positiveInt(
    import.meta.env.VITE_CAPTURE_MAX_WIDTH,
    DEFAULT_CAPTURE.maxWidth,
  ),
  jpegQuality: boundedNumber(
    import.meta.env.VITE_JPEG_QUALITY,
    DEFAULT_CAPTURE.jpegQuality,
    0.1,
    1,
  ),
};

interface AppConfig {
  gatewayWs: string;
  sessionId: string;
}

function defaultSessionId(): string {
  return `op-${Math.random().toString(36).slice(2, 8)}`;
}

function readStoredSessionId(): string | null {
  try {
    return sanitizeSessionId(
      window.sessionStorage.getItem(SESSION_STORAGE_KEY),
    );
  } catch {
    return null;
  }
}

function readConfig(): AppConfig {
  const params = new URLSearchParams(window.location.search);
  const gatewayWs =
    params.get('gateway')?.trim() ||
    import.meta.env.VITE_GATEWAY_WS?.trim() ||
    DEFAULT_GATEWAY_WS;
  const urlSession = sanitizeSessionId(params.get('session'));
  const envSession = sanitizeSessionId(import.meta.env.VITE_SESSION_ID);
  const sessionId =
    urlSession || readStoredSessionId() || envSession || defaultSessionId();
  return { gatewayWs, sessionId };
}

export default function MonitoringWorkspace({
  onHome,
}: {
  onHome: () => void;
}) {
  const initial = useMemo(() => readConfig(), []);
  const [sessionId, setSessionId] = useState(initial.sessionId);
  const [gatewayWs] = useState(initial.gatewayWs);
  const [targetFps, setTargetFps] = useState(DEFAULT_FPS);
  const [transport, setTransport] = useState<'binary' | 'json'>('binary');
  const [jwtToken, setJwtToken] = useState<string>('');

  // Tab View
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    const tab = window.location.hash.split('/')[1];
    return ['live', 'history', 'insights', 'health', 'settings'].includes(
      tab ?? '',
    )
      ? (tab as TabId)
      : 'overview';
  });
  useEffect(() => {
    const sync = () => {
      const tab = window.location.hash.split('/')[1];
      setActiveTab(
        ['live', 'history', 'insights', 'health', 'settings'].includes(
          tab ?? '',
        )
          ? (tab as TabId)
          : 'overview',
      );
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const changeTab = (tab: TabId) => {
    setActiveTab(tab);
    window.location.hash = `workspace/${tab}`;
  };

  // Theme Management
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'light' || stored === 'dark') return stored;
    } catch {
      // Fallback
    }
    return 'dark';
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore
    }
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Audio Alerts
  const [audioAlerts, setAudioAlerts] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(AUDIO_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const toggleAudio = useCallback(() => {
    setAudioAlerts((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUDIO_STORAGE_KEY, String(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  // Frame Source
  const [source, setSource] = useState<FrameSource>('none');

  const url = useMemo(
    () => buildSessionUrl(gatewayWs, sessionId, jwtToken),
    [gatewayWs, sessionId, jwtToken],
  );
  const { state, session } = useFatigueSession({ url, fps: targetFps });

  const nowMs = useNow(1_000);
  const measuredSendFps = useRate(state.framesSent);
  const measuredReceiveFps = useRate(state.telemetryReceived);

  const diagnostics = useGatewayDiagnostics({
    baseUrl: httpBaseFromWsUrl(url),
  });
  const sessionMetrics = findSessionMetrics(diagnostics.sessions, sessionId);

  // Per-tab isolated session persistence
  useEffect(() => {
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    } catch {
      // Ignore
    }
  }, [sessionId]);

  // Camera Management
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraMessage, setCameraMessage] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const controllerRef = useRef<CameraController | null>(null);

  useEffect(() => {
    const controller = new CameraController(() => {
      setCameraStatus(controller.status);
      setCameraMessage(controller.message);
      setStream(controller.getStream());
    });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (source === 'camera') {
      void controller.start();
    } else {
      controller.stop();
    }
  }, [source]);

  // Frame Provider
  const placeholder = useMemo(() => createPlaceholderFrame(), []);

  useEffect(() => {
    if (source === 'camera') {
      if (transport === 'binary') {
        session.setFrameProvider(
          () => controllerRef.current?.captureBinary(CAPTURE) ?? null,
        );
      } else {
        session.setFrameProvider(
          () => controllerRef.current?.capture(CAPTURE) ?? null,
        );
      }
    } else if (source === 'demo') {
      if (transport === 'binary') {
        session.setFrameProvider(() =>
          placeholder ? base64ToBinaryFrame(placeholder, Date.now()) : null,
        );
      } else {
        session.setFrameProvider(() => placeholder);
      }
    } else {
      session.setFrameProvider(null);
    }
    return () => session.setFrameProvider(null);
  }, [session, source, placeholder, transport]);

  const visionMode: VisionMode = asVisionMode(state.telemetry?.mode);

  const level = state.assessment?.risk_level ?? 'UNKNOWN';

  // Audio warning on high/critical alert transition
  const prevLevelRef = useRef<string>(level);
  useEffect(() => {
    const prev = prevLevelRef.current;
    if (
      audioAlerts &&
      (level === 'HIGH' || level === 'CRITICAL') &&
      prev !== 'HIGH' &&
      prev !== 'CRITICAL'
    ) {
      try {
        const audioCtx = new (window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, audioCtx.currentTime);
        osc.frequency.setValueAtTime(660, audioCtx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(
          0.01,
          audioCtx.currentTime + 0.5,
        );
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.onended = () => {
          void audioCtx.close();
        };
        osc.stop(audioCtx.currentTime + 0.5);
      } catch {
        // AudioContext not allowed before user interaction
      }
    }
    prevLevelRef.current = level;
  }, [level, audioAlerts]);

  const handleUseDemo = useCallback(() => setSource('demo'), []);
  const handleStartCamera = useCallback(() => {
    setActiveTab('live');
    window.location.hash = 'workspace/live';
    if (source === 'camera') {
      if (controllerRef.current?.status !== 'live')
        void controllerRef.current?.start();
    } else setSource('camera');
  }, [source]);
  const handleStop = useCallback(() => setSource('none'), []);
  const changeSessionId = useCallback((id: string) => {
    const clean = sanitizeSessionId(id);
    if (clean) setSessionId(clean);
  }, []);
  const handleRetry = useCallback(() => session.retryNow(), [session]);

  return (
    <div className="workspace min-h-full">
      <a
        className="skip-link"
        href="#workspace-main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('workspace-main')?.focus();
        }}
      >
        Skip to content
      </a>
      <StatusHeader
        connection={state.connection}
        modeClass={state.telemetry?.mode_class ?? 'unknown'}
        frameSource={source}
        cameraLive={stream !== null}
        onRetry={handleRetry}
        onHome={onHome}
      />

      {/* Navigation Tabs Bar */}
      <NavigationTabs
        activeTab={activeTab}
        onTabChange={changeTab}
        level={level}
        theme={theme}
        onToggleTheme={toggleTheme}
        audioAlerts={audioAlerts}
        onToggleAudio={toggleAudio}
        problemsCount={state.problems.length}
      />

      {/* Main View Area */}
      <main
        tabIndex={-1}
        id="workspace-main"
        className="workspace-main page-width"
      >
        <div className="workspace-heading">
          <div>
            <span className="eyebrow">YOUR ATTENTION WORKSPACE</span>
            <h1>
              {
                {
                  overview: 'A clearer picture.',
                  live: 'In the moment.',
                  history: 'Your session, in view.',
                  insights: 'Behind the signals.',
                  health: 'Connected systems.',
                  settings: 'Make it yours.',
                }[activeTab]
              }
            </h1>
          </div>
          <div className="workspace-heading-meta">
            <span className="session-label">SESSION</span>
            <code>{sessionId}</code>
          </div>
        </div>
        <div key={activeTab} className="workspace-view space-y-5">
          {state.lastProblem &&
            (state.connection === 'error' ||
              state.connection === 'degraded') && (
              <Notice tone="warn" title="Monitoring connection needs attention">
                {state.lastProblem}
              </Notice>
            )}
          {visionMode === 'onnx' && source === 'demo' ? (
            <Notice
              tone="warn"
              title="Real inference is configured, but frames are synthetic"
            >
              Demo frames contain no face. Use your camera for model inference.
            </Notice>
          ) : null}

          {/* Tab 1: Overview */}
          {activeTab === 'overview' && (
            <OverviewView
              state={state}
              history={state.history}
              maxHistory={900}
              level={level}
              source={source}
              onUseDemo={handleUseDemo}
              onStartCamera={handleStartCamera}
              connection={state.connection}
              telemetryAtMs={state.telemetryAtMs}
              nowMs={nowMs}
              onStop={handleStop}
            />
          )}

          {/* Tab 2: Live Monitoring */}
          {activeTab === 'live' && (
            <div className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <RiskPanel
                    assessment={state.assessment}
                    assessmentAtMs={state.assessmentAtMs}
                    telemetry={state.telemetry}
                    telemetryAtMs={state.telemetryAtMs}
                    connection={state.connection}
                    nowMs={nowMs}
                  />
                </div>
                <CameraPanel
                  stream={stream}
                  source={source}
                  cameraStatus={cameraStatus}
                  cameraMessage={cameraMessage}
                  visionMode={visionMode}
                  telemetry={state.telemetry}
                  measuredFps={measuredSendFps}
                  targetFps={targetFps}
                  connection={state.connection}
                  onStartCamera={handleStartCamera}
                  onUseDemo={handleUseDemo}
                  onStop={handleStop}
                />
              </div>

              <RiskTimeline
                history={state.history}
                maxHistory={900}
                level={level}
              />

              <div className="grid gap-4 lg:grid-cols-2">
                <TelemetryPanel telemetry={state.telemetry} />
                <ExplainabilityPanel assessment={state.assessment} />
              </div>
            </div>
          )}

          {/* Tab 3: Session History */}
          {activeTab === 'history' && (
            <SessionHistoryView
              history={state.history}
              narratives={state.narrativeLog}
              sessionId={sessionId}
              framesSent={state.framesSent}
              framesProcessed={sessionMetrics?.framesProcessed ?? 0}
              xaiBaseUrl={
                import.meta.env.VITE_XAI_HTTP?.trim() || 'http://localhost:8100'
              }
              token={jwtToken}
            />
          )}

          {/* Tab 4: AI Insights & Explainability */}
          {activeTab === 'insights' && (
            <div className="space-y-4">
              <NarrativePanel
                narrative={state.narrative}
                log={state.narrativeLog}
              />
              <ExplainabilityPanel assessment={state.assessment} />
            </div>
          )}

          {/* Tab 5: System Health */}
          {activeTab === 'health' && (
            <div className="space-y-4">
              <SystemHealthView
                state={state}
                diagnostics={diagnostics}
                sessionMetrics={sessionMetrics}
                measuredSendFps={measuredSendFps}
                measuredReceiveFps={measuredReceiveFps}
                nowMs={nowMs}
                sessionId={sessionId}
                visionUrl={
                  import.meta.env.VITE_VISION_HTTP?.trim() ||
                  'http://localhost:8000'
                }
                xaiUrl={
                  import.meta.env.VITE_XAI_HTTP?.trim() ||
                  'http://localhost:8100'
                }
              />
              <details className="advanced-details">
                <summary>Advanced diagnostics</summary>
                <div className="mt-5">
                  <DiagnosticsPanel
                    state={state}
                    diagnostics={diagnostics}
                    sessionMetrics={sessionMetrics}
                    measuredSendFps={measuredSendFps}
                    measuredReceiveFps={measuredReceiveFps}
                    nowMs={nowMs}
                  />
                </div>
              </details>
            </div>
          )}

          {/* Tab 6: Settings */}
          {activeTab === 'settings' && (
            <SettingsView
              sessionId={sessionId}
              onSessionChange={changeSessionId}
              gatewayWs={gatewayWs}
              fps={targetFps}
              onFpsChange={setTargetFps}
              theme={theme}
              onToggleTheme={toggleTheme}
              audioAlerts={audioAlerts}
              onToggleAudio={toggleAudio}
              transport={transport}
              onTransportChange={setTransport}
              jwtToken={jwtToken}
              onJwtTokenChange={setJwtToken}
              xaiBaseUrl={
                import.meta.env.VITE_XAI_HTTP?.trim() || 'http://localhost:8100'
              }
            />
          )}
        </div>
      </main>

      <Disclaimer />
    </div>
  );
}
