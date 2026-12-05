import { useEffect, useRef } from 'react';
import { Badge, MetricRow, Notice, Panel } from './primitives';
import { Icon } from './Icon';
import { formatLatency, formatNumber } from '../lib/format';
import type { CameraStatus } from '../lib/frameSource';
import type {
  ConnectionState,
  FrameSource,
  Telemetry,
  VisionMode,
} from '../types';

export interface CameraPanelProps {
  stream: MediaStream | null;
  source: FrameSource;
  cameraStatus: CameraStatus;
  cameraMessage: string | null;
  visionMode: VisionMode;
  telemetry: Telemetry | null;
  measuredFps: number | null;
  targetFps: number;
  connection: ConnectionState;
  onStartCamera: () => void;
  onUseDemo: () => void;
  onStop: () => void;
}

export function CameraPanel({
  stream,
  source,
  cameraStatus,
  cameraMessage,
  visionMode,
  telemetry,
  measuredFps,
  targetFps,
  connection,
  onStartCamera,
  onUseDemo,
  onStop,
}: CameraPanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    if (stream) void video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  const live = stream !== null;
  const failed = ['denied', 'error', 'unavailable'].includes(cameraStatus);
  return (
    <Panel
      title="Camera & input"
      aside={
        <Badge
          tone={live ? 'live' : source === 'demo' ? 'synthetic' : 'neutral'}
        >
          {live ? 'Camera on' : source === 'demo' ? 'Demo input' : 'Camera off'}
        </Badge>
      }
    >
      <div className="camera-preview">
        <video
          ref={videoRef}
          className={live ? '' : 'hidden'}
          autoPlay
          playsInline
          muted
          aria-label="Live camera preview"
        />
        {!live && (
          <div className="camera-empty">
            <Icon name={source === 'demo' ? 'scan' : 'camera'} size={30} />
            <h3>
              {cameraStatus === 'requesting'
                ? 'Waiting for permission…'
                : source === 'demo'
                  ? 'Explore without a camera.'
                  : 'Your camera. Your signal.'}
            </h3>
            <p>
              {source === 'demo'
                ? 'Demo mode sends blank frames. A stub vision service generates synthetic signals.'
                : 'Start your camera to begin sending frames for analysis.'}
            </p>
          </div>
        )}
        <span className="camera-corner top-left" />
        <span className="camera-corner bottom-right" />
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          className="button button-small button-primary"
          onClick={onStartCamera}
          disabled={live || cameraStatus === 'requesting'}
        >
          {live ? 'Camera running' : failed ? 'Retry camera' : 'Start camera'}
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
      {failed && source === 'camera' && (
        <div className="mb-4">
          <Notice
            tone="warn"
            title={
              cameraStatus === 'denied'
                ? 'Camera access blocked'
                : 'Camera unavailable'
            }
          >
            {cameraMessage ||
              'Check camera access in your browser, then retry.'}
          </Notice>
        </div>
      )}
      {visionMode === 'stub' && (
        <div className="mb-4">
          <Notice tone="synthetic">
            The service is generating synthetic data. These are not
            measurements.
          </Notice>
        </div>
      )}
      <dl>
        <MetricRow
          label="Send rate"
          value={
            measuredFps === null ? '—' : `${formatNumber(measuredFps, 1)} fps`
          }
          source={`target ${targetFps}`}
        />
        <MetricRow
          label="Processing"
          value={formatLatency(telemetry?.inference_latency_ms)}
        />
        <MetricRow
          label="Face detected"
          value={
            telemetry?.face_detected === true
              ? 'Yes'
              : telemetry?.face_detected === false
                ? 'No'
                : '—'
          }
        />
        <MetricRow label="Connection" value={connection} />
      </dl>
    </Panel>
  );
}
