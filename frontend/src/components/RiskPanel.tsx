import { Badge, MetricRow, Notice, Panel, RiskChip } from './primitives';
import { formatDuration, formatPercent, formatSince } from '../lib/format';
import { useSinceChange } from '../lib/hooks';
import type { Assessment, ConnectionState, Telemetry } from '../types';

export interface RiskPanelProps {
  assessment: Assessment | null;
  assessmentAtMs: number | null;
  telemetry: Telemetry | null;
  telemetryAtMs: number | null;
  connection: ConnectionState;
  nowMs: number;
}

export function RiskPanel({
  assessment,
  assessmentAtMs,
  telemetry,
  telemetryAtMs,
  connection,
  nowMs,
}: RiskPanelProps) {
  const level = assessment?.risk_level ?? 'UNKNOWN';
  const since = useSinceChange(level);
  const stale = assessmentAtMs !== null && nowMs - assessmentAtMs > 10_000;
  return (
    <Panel
      title="Current assessment"
      aside={
        <>
          <Badge
            tone={
              assessment?.mode_class === 'live'
                ? 'live'
                : assessment?.mode_class === 'synthetic'
                  ? 'synthetic'
                  : 'neutral'
            }
          >
            {assessment?.mode_class === 'live'
              ? 'Measured signals'
              : assessment?.mode_class === 'synthetic'
                ? 'Synthetic signals'
                : 'Unverified signals'}
          </Badge>
          {stale && <Badge tone="warn">Stale</Badge>}
        </>
      }
    >
      <div className="live-risk-head">
        <div>
          <p>Fatigue risk</p>
          <strong>{formatPercent(telemetry?.risk_score, 0)}</strong>
        </div>
        <div>
          <RiskChip label="Fatigue assessment" level={level} />
          {assessment?.trend && (
            <p className="mt-3 text-right text-sm capitalize text-slate-400">
              {assessment.trend}
            </p>
          )}
        </div>
      </div>
      {stale && (
        <div className="mb-4">
          <Notice tone="warn">
            The last assessment is over 10 seconds old. It may no longer reflect
            the operator.
          </Notice>
        </div>
      )}
      {assessment?.early_drift && (
        <div className="mb-4">
          <Notice tone="warn" title="Early fatigue indicators">
            Eye or facial signals are drifting before classifier risk rises.
          </Notice>
        </div>
      )}
      {assessment?.calibrating && (
        <div className="mb-4">
          <Notice tone="info">
            Learning your baseline. Treat findings as provisional during the
            first minute.
          </Notice>
        </div>
      )}
      {level === 'UNKNOWN' && assessment && (
        <div className="mb-4">
          <Notice tone="warn">
            Insufficient usable data. An unknown assessment does not indicate
            safety.
          </Notice>
        </div>
      )}
      <dl>
        <MetricRow
          label="Smoothed fatigue"
          value={formatPercent(assessment?.p_fatigue_smoothed, 1)}
        />
        <MetricRow
          label="Confidence"
          value={assessment?.confidence ?? '—'}
          source={
            assessment?.reliability === false ? 'Low reliability' : undefined
          }
          tone="warn"
        />
        <MetricRow
          label="Time in state"
          value={assessment ? formatDuration(nowMs - since) : '—'}
        />
        <MetricRow
          label="Last assessment"
          value={
            assessmentAtMs === null ? '—' : formatSince(assessmentAtMs, nowMs)
          }
        />
        <MetricRow
          label="Last signal"
          value={
            telemetryAtMs === null ? '—' : formatSince(telemetryAtMs, nowMs)
          }
        />
      </dl>
      {assessment?.recommended_action && (
        <div className="recommended-action">
          <span className="eyebrow">SUGGESTED ACTION</span>
          <p>{assessment.recommended_action}</p>
        </div>
      )}
      {assessment?.quality_notes?.length ? (
        <ul className="mt-4 space-y-2 text-sm text-slate-400">
          {assessment.quality_notes.slice(0, 4).map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      ) : null}
      {connection !== 'connected' && (
        <p className="mt-4 text-sm text-slate-400">
          Connection {connection}. Displayed values may be from an earlier
          reading.
        </p>
      )}
    </Panel>
  );
}
