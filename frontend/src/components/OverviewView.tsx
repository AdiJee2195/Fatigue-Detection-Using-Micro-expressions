import type { SessionState, HistoryPoint } from '../lib/FatigueSession';
import {
  asSignalStatus,
  SIGNAL_STATUS_LABELS,
  type ConnectionState,
  type FrameSource,
  type RiskLevel,
} from '../types';
import { Panel, Badge, RiskChip } from './primitives';
import { formatPercent, formatNumber } from '../lib/format';
import { RiskTimeline } from './RiskTimeline';
import { Icon } from './Icon';

interface OverviewViewProps {
  state: SessionState;
  history: HistoryPoint[];
  maxHistory: number;
  level: RiskLevel;
  source: FrameSource;
  onUseDemo: () => void;
  onStartCamera: () => void;
  onStop: () => void;
  connection: ConnectionState;
  telemetryAtMs: number | null;
  nowMs: number;
}

export function OverviewView({
  state,
  history,
  maxHistory,
  level,
  source,
  onUseDemo,
  onStartCamera,
  onStop,
  connection,
  telemetryAtMs,
  nowMs,
}: OverviewViewProps) {
  const telemetry = state.telemetry;
  const assessment = state.assessment;
  const stale = telemetryAtMs !== null && nowMs - telemetryAtMs > 10_000;
  const assessmentStale =
    state.assessmentAtMs !== null && nowMs - state.assessmentAtMs > 10_000;
  const risk =
    typeof telemetry?.risk_score === 'number' &&
    Number.isFinite(telemetry.risk_score)
      ? Math.max(0, Math.min(1, telemetry.risk_score))
      : null;
  const signals = [
    {
      name: 'Eye openness',
      value: formatNumber(telemetry?.ear, 2),
      key: 'ear',
      icon: 'eye' as const,
    },
    {
      name: 'Microsleep',
      value: formatPercent(telemetry?.class_probs?.['microsleep'], 0),
      key: 'class_probs',
      icon: 'activity' as const,
    },
    {
      name: 'Yawning',
      value: formatPercent(telemetry?.class_probs?.['yawning'], 0),
      key: 'class_probs',
      icon: 'scan' as const,
    },
  ];
  const elevated = level === 'HIGH' || level === 'CRITICAL';
  return (
    <div className="space-y-5">
      {elevated && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 p-5 text-sm text-red-200"
        >
          <strong>
            {level === 'CRITICAL'
              ? 'Critical fatigue indicators'
              : 'Elevated fatigue indicators'}
          </strong>
          <p className="mt-2">
            {assessment?.recommended_action ||
              'Take a break and review the current assessment.'}
            {assessment?.mode_class === 'synthetic'
              ? ' These are simulated indicators.'
              : ''}
          </p>
        </div>
      )}
      <div className="source-bar">
        <div className="source-bar-copy">
          <Icon name={source === 'camera' ? 'camera' : 'scan'} size={24} />
          <div>
            <strong>
              {source === 'camera'
                ? 'Camera input selected'
                : source === 'demo'
                  ? 'Exploring demo mode'
                  : 'Ready when you are.'}
            </strong>
            <p>
              {source === 'camera'
                ? 'Open Live monitor to view and manage your camera.'
                : source === 'demo'
                  ? 'Synthetic signals. No camera in use.'
                  : 'Connect your camera or explore with synthetic signals.'}
            </p>
          </div>
        </div>
        <div className="source-bar-actions">
          <button
            className="button button-small button-primary"
            onClick={onStartCamera}
          >
            <Icon name="camera" size={16} />
            {source === 'camera' ? 'View camera' : 'Start camera'}
          </button>
          <button
            className="button button-small"
            onClick={onUseDemo}
            disabled={source === 'demo'}
          >
            Demo mode
          </button>
          {source !== 'none' && (
            <button className="button button-small" onClick={onStop}>
              Stop input
            </button>
          )}
        </div>
      </div>
      <div className="overview-grid">
        <Panel
          title="Fatigue risk"
          aside={
            <Badge tone={stale || assessmentStale ? 'warn' : 'neutral'}>
              {source === 'none' && telemetry
                ? 'Input stopped'
                : stale || assessmentStale
                  ? 'Stale data'
                  : telemetry
                    ? 'Latest reading'
                    : 'Awaiting signals'}
            </Badge>
          }
        >
          <div className="risk-overview">
            <div className="risk-ring">
              <svg viewBox="0 0 160 160" aria-hidden="true">
                <circle
                  cx="80"
                  cy="80"
                  r="68"
                  fill="none"
                  stroke="var(--line)"
                  strokeWidth="5"
                />
                <circle
                  cx="80"
                  cy="80"
                  r="68"
                  fill="none"
                  stroke={elevated ? '#f09d79' : 'var(--accent)'}
                  strokeWidth="5"
                  strokeDasharray={`${(risk ?? 0) * 427.26} 427.26`}
                  strokeLinecap="round"
                />
              </svg>
              <div>
                <strong>{risk === null ? '—' : formatPercent(risk, 0)}</strong>
                <small>risk score</small>
              </div>
            </div>
            <div className="risk-overview-copy">
              <RiskChip label="Current assessment" level={level} />
              <p>
                {!assessment
                  ? 'An assessment will appear when enough signals are available.'
                  : assessmentStale
                    ? 'Last assessment is over 10 seconds old.'
                    : assessment.recommended_action ||
                      (assessment.calibrating
                        ? 'Learning your baseline. Findings are provisional.'
                        : 'Open Insights to see the contributing signals.')}
              </p>
            </div>
          </div>
          <div className="risk-overview-foot">
            <span>Assessment confidence</span>
            <span>{assessment?.confidence ?? '—'}</span>
          </div>
        </Panel>
        <Panel
          title="The key signals"
          aside={
            <Badge
              tone={
                telemetry?.mode_class === 'live'
                  ? 'live'
                  : telemetry?.mode_class === 'synthetic'
                    ? 'synthetic'
                    : 'neutral'
              }
            >
              {telemetry?.mode_class === 'live'
                ? 'Measured'
                : telemetry?.mode_class === 'synthetic'
                  ? 'Synthetic'
                  : 'No verified data'}
            </Badge>
          }
        >
          <div className="signal-cards">
            {signals.map((signal) => {
              const status = asSignalStatus(
                telemetry?.signal_status?.[signal.key],
              );
              return (
                <div key={signal.name} className="signal-card">
                  <Icon name={signal.icon} size={20} />
                  <p>{signal.name}</p>
                  <strong>{signal.value}</strong>
                  <Badge
                    tone={
                      status === 'live'
                        ? 'live'
                        : status === 'synthetic'
                          ? 'synthetic'
                          : 'neutral'
                    }
                  >
                    {SIGNAL_STATUS_LABELS[status]}
                  </Badge>
                </div>
              );
            })}
          </div>
          <div className="overview-signals-note">
            <Icon name="shield" size={15} />
            <span>
              {source === 'none' && telemetry
                ? 'Input stopped. Values show the last received reading.'
                : stale
                  ? 'Signals are over 10 seconds old.'
                  : connection !== 'connected'
                    ? 'Waiting for a connection to the monitoring service.'
                    : telemetry?.face_detected === true
                      ? 'Face detected in the latest frame.'
                      : telemetry?.face_detected === false
                        ? 'No face detected in the latest frame.'
                        : 'Signal quality appears here once processing begins.'}
            </span>
          </div>
        </Panel>
      </div>
      <div className="overview-bottom">
        <RiskTimeline history={history} maxHistory={maxHistory} level={level} />
        <Panel
          title="Your latest insight"
          aside={
            state.narrative.text ? (
              <Badge tone={state.narrative.streaming ? 'warn' : 'info'}>
                {state.narrative.streaming
                  ? 'Provisional'
                  : state.narrative.source === 'llm'
                    ? 'AI explanation'
                    : state.narrative.source === 'template' ||
                        state.narrative.source === 'template_fallback'
                      ? 'Rule-based'
                      : 'Source unknown'}
              </Badge>
            ) : undefined
          }
        >
          {state.narrative.text ? (
            <p className="text-sm leading-relaxed text-slate-200">
              {state.narrative.text}
            </p>
          ) : (
            <div className="insight-empty">
              <Icon name="spark" size={26} />
              <h3>A little more context.</h3>
              <p>
                When the assessment changes, a clear explanation will help you
                understand the signals behind it.
              </p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
