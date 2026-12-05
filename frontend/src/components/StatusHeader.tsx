import { Brand, Icon } from './Icon';
import { Badge } from './primitives';
import {
  CONNECTION_STATE_LABELS,
  type ConnectionState,
  type FrameSource,
  type ModeClass,
} from '../types';

interface StatusHeaderProps {
  connection: ConnectionState;
  modeClass: ModeClass;
  frameSource: FrameSource;
  cameraLive: boolean;
  onRetry: () => void;
  onHome: () => void;
}

export function StatusHeader({
  connection,
  modeClass,
  frameSource,
  cameraLive,
  onRetry,
  onHome,
}: StatusHeaderProps) {
  const connected = connection === 'connected';
  return (
    <header className="workspace-header">
      <div className="page-width workspace-header-inner">
        <div className="workspace-brand">
          <Brand onClick={onHome} />
          <span className="header-divider" />
          <span className="workspace-label">Workspace</span>
        </div>
        <div className="workspace-status">
          <span className="source-label">
            <Icon name={cameraLive ? 'camera' : 'scan'} size={16} />
            {cameraLive
              ? 'Camera on'
              : frameSource === 'demo'
                ? 'Demo input'
                : 'Camera off'}
          </span>
          {frameSource !== 'none' && (
            <Badge
              tone={
                modeClass === 'live'
                  ? 'live'
                  : modeClass === 'synthetic'
                    ? 'synthetic'
                    : 'neutral'
              }
            >
              {modeClass === 'live'
                ? 'Measured data'
                : modeClass === 'synthetic'
                  ? 'Synthetic data'
                  : 'Unverified data'}
            </Badge>
          )}
          <span
            className={`connection-indicator ${connected ? 'is-connected' : ''}`}
            role="status"
          >
            <span />
            {connected ? 'Connected' : CONNECTION_STATE_LABELS[connection]}
          </span>
          {(connection === 'error' || connection === 'closed') && (
            <button className="button button-small" onClick={onRetry}>
              Reconnect
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
