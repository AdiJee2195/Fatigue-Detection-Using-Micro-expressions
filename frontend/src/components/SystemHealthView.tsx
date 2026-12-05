import { useEffect, useState } from 'react';
import type { SessionState } from '../lib/FatigueSession';
import type { GatewayDiagnostics, SessionMetrics } from '../lib/gatewayApi';
import { Panel, Badge, MetricRow } from './primitives';
import { formatLatency } from '../lib/format';

interface SystemHealthViewProps {
  state: SessionState;
  diagnostics: GatewayDiagnostics;
  sessionMetrics: SessionMetrics | null;
  measuredSendFps: number | null;
  measuredReceiveFps: number | null;
  nowMs: number;
  sessionId?: string;
  visionUrl?: string;
  xaiUrl?: string;
}
interface ServiceHealth {
  status?: string;
  mode?: string;
  model_loaded?: boolean;
  face_backend?: string;
  llm?: string;
  provider?: {
    enabled?: boolean;
    model?: string;
    calls?: number;
    failures?: number;
  };
}
interface ServiceResult {
  data: ServiceHealth | null;
  error: string | null;
}
const initial: ServiceResult = { data: null, error: null };

function useServiceHealth(url: string): ServiceResult {
  const [response, setResponse] = useState<{
    url: string;
    result: ServiceResult;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    const poll = async () => {
      if (document.hidden || running) return;
      running = true;
      try {
        const response = await fetch(`${url.replace(/\/+$/, '')}/health`, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(4000),
          ]),
        });
        if (!response.ok)
          throw new Error(`Service returned ${response.status}`);
        const data: ServiceHealth = await response.json();
        if (!controller.signal.aborted)
          setResponse({ url, result: { data, error: null } });
      } catch (error) {
        if (!controller.signal.aborted)
          setResponse({
            url,
            result: {
              data: null,
              error:
                error instanceof Error ? error.message : 'Service unavailable',
            },
          });
      } finally {
        running = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 5000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [url]);
  return response?.url === url ? response.result : initial;
}
const healthy = (status?: string) =>
  status === 'healthy' || status === 'ok' || status === 'UP';
export function SystemHealthView({
  state,
  diagnostics,
  sessionMetrics,
  measuredSendFps,
  measuredReceiveFps,
  visionUrl = 'http://localhost:8000',
  xaiUrl = 'http://localhost:8100',
}: SystemHealthViewProps) {
  const vision = useServiceHealth(visionUrl);
  const xai = useServiceHealth(xaiUrl);
  const services = [
    {
      name: 'Gateway',
      status: diagnostics.error
        ? 'Unreachable'
        : (diagnostics.health?.status ?? 'Connecting'),
      error: diagnostics.error,
      rows: [
        { label: 'Socket', value: state.connection },
        {
          label: 'Processed frames',
          value: sessionMetrics?.framesProcessed?.toLocaleString() ?? '—',
        },
        {
          label: 'Processing latency',
          value: formatLatency(sessionMetrics?.avgLatencyMs),
        },
      ],
    },
    {
      name: 'Vision',
      status: vision.error
        ? 'Unreachable'
        : (vision.data?.status ?? 'Connecting'),
      error: vision.error,
      rows: [
        { label: 'Pipeline', value: vision.data?.mode ?? '—' },
        {
          label: 'Model loaded',
          value:
            vision.data?.model_loaded === undefined
              ? '—'
              : vision.data.model_loaded
                ? 'Yes'
                : 'No',
        },
        { label: 'Face detector', value: vision.data?.face_backend ?? '—' },
      ],
    },
    {
      name: 'Explanation engine',
      status: xai.error ? 'Unreachable' : (xai.data?.status ?? 'Connecting'),
      error: xai.error,
      rows: [
        { label: 'Provider', value: xai.data?.llm ?? '—' },
        { label: 'Model', value: xai.data?.provider?.model ?? '—' },
        {
          label: 'Provider failures',
          value: xai.data?.provider?.failures?.toLocaleString() ?? '—',
        },
      ],
    },
  ];
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-3">
        {services.map((service) => (
          <Panel
            key={service.name}
            title={service.name}
            aside={
              <Badge
                tone={
                  healthy(service.status)
                    ? 'live'
                    : service.error
                      ? 'warn'
                      : 'neutral'
                }
              >
                {service.status}
              </Badge>
            }
          >
            <dl>
              {service.rows.map((row) => (
                <MetricRow
                  key={row.label}
                  label={row.label}
                  value={row.value}
                />
              ))}
            </dl>
            {service.error && (
              <p className="mt-4 text-sm text-slate-400">{service.error}</p>
            )}
          </Panel>
        ))}
      </div>
      <Panel title="Stream activity">
        <div className="grid gap-5 sm:grid-cols-2">
          <dl>
            <MetricRow
              label="Sending"
              value={
                measuredSendFps === null
                  ? '—'
                  : `${measuredSendFps.toFixed(1)} fps`
              }
            />
            <MetricRow
              label="Receiving"
              value={
                measuredReceiveFps === null
                  ? '—'
                  : `${measuredReceiveFps.toFixed(1)} fps`
              }
            />
          </dl>
          <dl>
            <MetricRow label="Reconnects" value={state.reconnects} />
            <MetricRow label="Skipped frames" value={state.framesSkipped} />
          </dl>
        </div>
      </Panel>
    </div>
  );
}
