import { lazy, Suspense, useEffect, useState } from 'react';
import { LandingPage } from './components/LandingPage';
export { sanitizeSessionId } from './lib/sessionId';

const MonitoringWorkspace = lazy(() => import('./MonitoringWorkspace'));

export default function App() {
  const [workspace, setWorkspace] = useState(() =>
    window.location.hash.startsWith('#workspace'),
  );
  useEffect(() => {
    const sync = () =>
      setWorkspace(window.location.hash.startsWith('#workspace'));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    document.title = workspace
      ? 'Workspace — Vigil'
      : 'Vigil — Attention intelligence.';
    if (!workspace) {
      document.documentElement.classList.remove('light');
      document.documentElement.classList.add('dark');
    }
  }, [workspace]);
  const navigate = (hash: string) => {
    window.location.hash = hash;
    window.scrollTo({ top: 0 });
  };
  return workspace ? (
    <Suspense
      fallback={
        <div className="workspace-loading" role="status">
          <span className="loading-ring" />
          Opening your workspace…
        </div>
      }
    >
      <MonitoringWorkspace onHome={() => navigate('')} />
    </Suspense>
  ) : (
    <LandingPage
      onLaunch={(view = 'overview') => navigate(`workspace/${view}`)}
    />
  );
}
