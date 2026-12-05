import { useState, useMemo, useEffect } from 'react';
import type { HistoryPoint, NarrativeEntry } from '../lib/FatigueSession';
import type { RiskLevel } from '../types';
import { Panel, Badge, RiskChip } from './primitives';
import { formatPercent, formatDuration, formatNumber } from '../lib/format';
import {
  fetchHistorySessions,
  deleteHistorySession,
  type HistorySessionSummary,
} from '../lib/gatewayApi';

interface SessionHistoryViewProps {
  history: HistoryPoint[];
  narratives: NarrativeEntry[];
  sessionId: string;
  framesSent: number;
  framesProcessed: number;
  xaiBaseUrl?: string;
  token?: string;
}

export function SessionHistoryView({
  history,
  narratives,
  sessionId,
  framesSent,
  framesProcessed,
  xaiBaseUrl = 'http://localhost:8100',
  token,
}: SessionHistoryViewProps) {
  const [view, setView] = useState<'current' | 'saved'>('current');
  const [filter, setFilter] = useState('ALL');
  const [response, setResponse] = useState<{
    key: string;
    data: HistorySessionSummary[];
    error: string | null;
  } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [deleting, setDeleting] = useState<string | null>(null);
  const requestKey = JSON.stringify([xaiBaseUrl, token, refresh]);
  const currentResponse = response?.key === requestKey ? response : null;
  const saved = currentResponse?.data ?? [];
  const loading = view === 'saved' && currentResponse === null;
  const error = currentResponse?.error ?? null;
  useEffect(() => {
    if (view !== 'saved') return;
    let active = true;
    void fetchHistorySessions(xaiBaseUrl, token)
      .then((data) => {
        if (active) setResponse({ key: requestKey, data, error: null });
      })
      .catch((err) => {
        if (active)
          setResponse({
            key: requestKey,
            data: [],
            error:
              err instanceof Error
                ? err.message
                : 'Unable to load saved sessions.',
          });
      });
    return () => {
      active = false;
    };
  }, [view, xaiBaseUrl, token, requestKey]);
  const remove = async (id: string) => {
    if (!window.confirm(`Permanently delete saved session “${id}”?`)) return;
    setDeleting(id);
    setResponse((previous) =>
      previous?.key === requestKey ? { ...previous, error: null } : previous,
    );
    try {
      await deleteHistorySession(id, xaiBaseUrl, token);
      setResponse((previous) =>
        previous?.key === requestKey
          ? {
              ...previous,
              data: previous.data.filter((row) => row.session_id !== id),
            }
          : previous,
      );
    } catch (err) {
      setResponse((previous) =>
        previous?.key === requestKey
          ? {
              ...previous,
              error:
                err instanceof Error
                  ? err.message
                  : 'Unable to delete the session.',
            }
          : previous,
      );
    } finally {
      setDeleting(null);
    }
  };
  const filtered = useMemo(
    () =>
      history
        .filter((p) => filter === 'ALL' || p.level === filter)
        .slice()
        .reverse(),
    [history, filter],
  );
  const risks = history.flatMap((p) =>
    typeof p.risk === 'number' && Number.isFinite(p.risk) ? [p.risk] : [],
  );
  const peak = risks.length ? Math.max(...risks) : undefined;
  const elevated = history.filter(
    (p) => p.level === 'HIGH' || p.level === 'CRITICAL',
  ).length;
  const exportReport = () => {
    const report = {
      exportedAt: new Date().toISOString(),
      sessionId,
      summary: {
        totalSamples: history.length,
        framesSent,
        framesProcessed,
        elevatedSamples: elevated,
        peakRiskScore: peak ?? null,
      },
      history,
      narratives,
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `vigil-session-${sessionId}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex gap-2">
          <button
            className={`button button-small ${view === 'current' ? 'button-primary' : ''}`}
            onClick={() => setView('current')}
            aria-pressed={view === 'current'}
          >
            Current session
          </button>
          <button
            className={`button button-small ${view === 'saved' ? 'button-primary' : ''}`}
            onClick={() => {
              setRefresh((n) => n + 1);
              setView('saved');
            }}
            aria-pressed={view === 'saved'}
          >
            Saved sessions
          </button>
        </div>
        {view === 'current' ? (
          <button
            className="button button-small"
            onClick={exportReport}
            disabled={!history.length && !narratives.length}
          >
            Export JSON
          </button>
        ) : (
          <button
            className="button button-small"
            onClick={() => setRefresh((n) => n + 1)}
            disabled={loading}
          >
            Refresh
          </button>
        )}
      </div>
      {view === 'current' ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              { label: 'Recorded samples', value: history.length },
              { label: 'Peak risk', value: formatPercent(peak, 0) },
              { label: 'Elevated samples', value: elevated },
              { label: 'Explanations', value: narratives.length },
            ].map((item) => (
              <div className="panel" key={item.label}>
                <p className="text-sm text-slate-400">{item.label}</p>
                <p className="mt-3 text-3xl font-medium tracking-tight text-slate-100">
                  {item.value}
                </p>
              </div>
            ))}
          </div>
          <Panel
            title="Session timeline"
            aside={
              <>
                <label htmlFor="risk-filter" className="text-sm text-slate-400">
                  Risk
                </label>
                <select
                  id="risk-filter"
                  className="text-input"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  {[
                    'ALL',
                    'LOW',
                    'MODERATE',
                    'HIGH',
                    'CRITICAL',
                    'UNKNOWN',
                  ].map((item) => (
                    <option key={item} value={item}>
                      {item === 'ALL'
                        ? 'All levels'
                        : item.charAt(0) + item.slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
              </>
            }
          >
            {!filtered.length ? (
              <p className="py-12 text-center text-sm text-slate-400">
                {history.length
                  ? 'No samples match this filter.'
                  : 'Your session history appears as signals arrive.'}
              </p>
            ) : (
              <div className="max-h-[500px] overflow-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Elapsed</th>
                      <th>Risk score</th>
                      <th>Smoothed fatigue</th>
                      <th>Assessment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((point, index) => (
                      <tr key={`${point.tSec}-${index}`}>
                        <td>{formatDuration(point.tSec * 1000)}</td>
                        <td>{formatPercent(point.risk ?? undefined, 1)}</td>
                        <td>{formatPercent(point.pFatigue ?? undefined, 1)}</td>
                        <td>
                          <RiskChip
                            label="Assessed risk"
                            level={(point.level ?? 'UNKNOWN') as RiskLevel}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      ) : (
        <Panel
          title="Saved sessions"
          aside={<Badge>{saved.length} sessions</Badge>}
        >
          {error && (
            <p role="alert" className="mb-4 text-sm text-red-300">
              {error}
            </p>
          )}
          {loading ? (
            <p
              className="py-12 text-center text-sm text-slate-400"
              role="status"
            >
              Loading sessions…
            </p>
          ) : !saved.length ? (
            <p className="py-12 text-center text-sm text-slate-400">
              {error
                ? 'Check the history service connection and access token, then refresh.'
                : 'No saved sessions yet.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Session</th>
                    <th>Started</th>
                    <th>Status</th>
                    <th>Frames</th>
                    <th>Peak risk</th>
                    <th>Eye openness</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {saved.map((row) => (
                    <tr key={row.session_id}>
                      <td>{row.session_id}</td>
                      <td>
                        {new Date(row.start_time * 1000).toLocaleString()}
                      </td>
                      <td>
                        <Badge
                          tone={row.status === 'active' ? 'live' : 'neutral'}
                        >
                          {row.status}
                        </Badge>
                      </td>
                      <td>{row.frame_count.toLocaleString()}</td>
                      <td>{formatPercent(row.peak_risk, 1)}</td>
                      <td>{formatNumber(row.avg_ear, 3)}</td>
                      <td>
                        <button
                          className="button button-small text-red-300"
                          disabled={deleting !== null}
                          onClick={() => void remove(row.session_id)}
                          aria-label={`Delete session ${row.session_id}`}
                        >
                          {deleting === row.session_id ? 'Deleting…' : 'Delete'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
