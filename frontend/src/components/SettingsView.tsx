import { useState } from 'react';
import { Panel, Notice } from './primitives';
import { sanitizeSessionId } from '../lib/sessionId';
import { Icon } from './Icon';

interface SettingsViewProps {
  sessionId: string;
  onSessionChange: (newId: string) => void;
  gatewayWs: string;
  fps: number;
  onFpsChange: (fps: number) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  audioAlerts: boolean;
  onToggleAudio: () => void;
  transport?: 'json' | 'binary';
  onTransportChange?: (transport: 'json' | 'binary') => void;
  jwtToken?: string;
  onJwtTokenChange?: (token: string) => void;
  xaiBaseUrl?: string;
}

export function SettingsView({
  sessionId,
  onSessionChange,
  gatewayWs,
  fps,
  onFpsChange,
  theme,
  onToggleTheme,
  audioAlerts,
  onToggleAudio,
  transport = 'binary',
  onTransportChange,
  jwtToken = '',
  onJwtTokenChange,
  xaiBaseUrl = 'http://localhost:8100',
}: SettingsViewProps) {
  const [draftSession, setDraftSession] = useState(sessionId);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [draftToken, setDraftToken] = useState(jwtToken);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const applySession = (event: React.FormEvent) => {
    event.preventDefault();
    const clean = sanitizeSessionId(draftSession);
    if (!clean) {
      setSessionError(
        'Use 1–64 letters, numbers, dots, underscores, or hyphens.',
      );
      setSessionNotice(null);
      return;
    }
    setSessionError(null);
    setDraftSession(clean);
    onSessionChange(clean);
    setSessionNotice('Session updated. A new session starts a fresh baseline.');
  };
  const newSession = () => {
    const fresh = `op-${crypto.randomUUID().slice(0, 8)}`;
    setDraftSession(fresh);
    onSessionChange(fresh);
    setSessionError(null);
    setSessionNotice('New session created.');
  };
  const requestToken = async () => {
    setRequesting(true);
    setAuthNotice(null);
    setAuthError(false);
    try {
      const response = await fetch(
        `${xaiBaseUrl.replace(/\/+$/, '')}/v1/auth/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: sessionId, role: 'operator' }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok)
        throw new Error(`Token service returned ${response.status}`);
      const data: { access_token?: unknown } = await response.json();
      if (typeof data.access_token !== 'string' || !data.access_token.trim())
        throw new Error('The service did not return a valid token.');
      setDraftToken(data.access_token);
      onJwtTokenChange?.(data.access_token);
      setAuthNotice('Access token applied.');
    } catch (error) {
      setAuthError(true);
      setAuthNotice(
        error instanceof Error ? error.message : 'Token request failed.',
      );
    } finally {
      setRequesting(false);
    }
  };
  const testChime = () => {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.setValueAtTime(587, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        void ctx.close();
      };
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch {
      /* Audio may be unavailable in this browser. */
    }
  };
  return (
    <div className="settings-grid">
      <div className="space-y-5">
        <Panel title="Session">
          <form onSubmit={applySession}>
            <label className="field-label" htmlFor="session-input">
              Session ID
            </label>
            <div className="form-row">
              <input
                className="text-input"
                id="session-input"
                value={draftSession}
                onChange={(e) => {
                  setDraftSession(e.target.value);
                  setSessionError(null);
                  setSessionNotice(null);
                }}
                maxLength={64}
                aria-invalid={!!sessionError}
                aria-describedby={
                  sessionError ? 'session-error' : 'session-help'
                }
              />
              <button
                className="button button-small button-primary"
                type="submit"
                disabled={draftSession === sessionId}
              >
                Apply
              </button>
            </div>
            <p className="form-note" id="session-help">
              Changing sessions starts a new baseline and clears the current
              view.
            </p>
            {sessionError && (
              <p id="session-error" className="inline-error" role="alert">
                {sessionError}
              </p>
            )}
            {sessionNotice && (
              <p className="inline-success" role="status">
                {sessionNotice}
              </p>
            )}
          </form>
          <button className="button button-small mt-3" onClick={newSession}>
            Create new session
          </button>
        </Panel>
        <Panel title="Preferences">
          <div className="preference-row">
            <div>
              <p>Appearance</p>
              <small>A comfortable view, day or night.</small>
            </div>
            <button className="button button-small" onClick={onToggleTheme}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
              {theme === 'dark' ? 'Light theme' : 'Dark theme'}
            </button>
          </div>
          <div className="preference-row">
            <div>
              <p>Sound alerts</p>
              <small>Play a tone when risk becomes high or critical.</small>
            </div>
            <div className="flex gap-2">
              <button className="button button-small" onClick={testChime}>
                Test sound
              </button>
              <button
                className="button button-small"
                onClick={onToggleAudio}
                aria-pressed={audioAlerts}
              >
                {audioAlerts ? 'On' : 'Off'}
              </button>
            </div>
          </div>
        </Panel>
        <Panel title="Capture">
          <label className="field-label" htmlFor="fps-slider">
            Capture rate <strong className="text-slate-100">{fps} fps</strong>
          </label>
          <input
            id="fps-slider"
            type="range"
            min="5"
            max="30"
            value={fps}
            onChange={(e) => onFpsChange(Number(e.target.value))}
            className="w-full accent-sky-500"
          />
          <p className="form-note">
            15 fps is recommended. Changing the rate reconnects the session.
          </p>
        </Panel>
      </div>
      <div className="space-y-5">
        <Panel title="Access">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onJwtTokenChange?.(draftToken.trim());
              setAuthError(false);
              setAuthNotice(
                draftToken.trim()
                  ? 'Access token applied.'
                  : 'Access token cleared.',
              );
            }}
          >
            <label className="field-label" htmlFor="token-input">
              Access token
            </label>
            <input
              className="text-input"
              id="token-input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={draftToken}
              onChange={(e) => {
                setDraftToken(e.target.value);
                setAuthNotice(null);
              }}
              placeholder="Paste a token if authentication is enabled"
            />
            <p className="form-note">
              Kept in memory for this visit. Used for streaming and saved
              sessions.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className="button button-small button-primary"
                type="submit"
              >
                Apply token
              </button>
              <button
                className="button button-small"
                type="button"
                onClick={() => void requestToken()}
                disabled={requesting}
              >
                {requesting ? 'Requesting…' : 'Request token'}
              </button>
            </div>
          </form>
          {authNotice && (
            <div className="mt-4">
              <Notice tone={authError ? 'error' : 'info'}>{authNotice}</Notice>
            </div>
          )}
        </Panel>
        <Panel title="Connection">
          <label className="field-label" htmlFor="gateway-url">
            Gateway
          </label>
          <input
            id="gateway-url"
            className="text-input"
            readOnly
            value={gatewayWs}
          />
          <p className="form-note">
            Set with the gateway URL parameter or deployment configuration.
          </p>
          <label className="field-label" htmlFor="transport-select">
            Frame transport
          </label>
          <select
            id="transport-select"
            className="text-input"
            value={transport}
            onChange={(e) =>
              onTransportChange?.(e.target.value as 'binary' | 'json')
            }
          >
            <option value="binary">Binary · recommended</option>
            <option value="json">JSON · compatibility</option>
          </select>
        </Panel>
      </div>
    </div>
  );
}
