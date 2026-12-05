import type { RiskLevel } from '../types';
import { Icon, type IconName } from './Icon';

export type TabId =
  | 'overview'
  | 'live'
  | 'history'
  | 'insights'
  | 'health'
  | 'settings';
interface NavigationTabsProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  level: RiskLevel;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  audioAlerts: boolean;
  onToggleAudio: () => void;
  problemsCount: number;
}
const tabs: { id: TabId; label: string; icon: IconName }[] = [
  { id: 'overview', label: 'Overview', icon: 'grid' },
  { id: 'live', label: 'Live monitor', icon: 'activity' },
  { id: 'history', label: 'Sessions', icon: 'clock' },
  { id: 'insights', label: 'Insights', icon: 'spark' },
  { id: 'health', label: 'System', icon: 'shield' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];
export function NavigationTabs({
  activeTab,
  onTabChange,
  level,
  theme,
  onToggleTheme,
  audioAlerts,
  onToggleAudio,
  problemsCount,
}: NavigationTabsProps) {
  return (
    <div className="workspace-nav">
      <div className="page-width workspace-nav-inner">
        <nav aria-label="Workspace navigation">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`nav-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => onTabChange(tab.id)}
              aria-current={activeTab === tab.id ? 'page' : undefined}
            >
              <Icon name={tab.icon} size={17} />
              <span>{tab.label}</span>
              {tab.id === 'live' &&
              (level === 'HIGH' || level === 'CRITICAL') ? (
                <span className="nav-alert" aria-label="Elevated risk" />
              ) : null}
              {tab.id === 'health' && problemsCount > 0 ? (
                <span
                  className="nav-count"
                  aria-label={`${problemsCount} recorded problems`}
                >
                  {problemsCount}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
        <div className="nav-tools">
          <button
            className="icon-button"
            type="button"
            aria-label={audioAlerts ? 'Mute alerts' : 'Enable sound alerts'}
            aria-pressed={audioAlerts}
            onClick={onToggleAudio}
          >
            <Icon name={audioAlerts ? 'volume' : 'muted'} size={18} />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            onClick={onToggleTheme}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
