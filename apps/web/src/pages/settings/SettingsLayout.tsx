import {
  Bell,
  CircleHelp,
  LockKeyhole,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';

import './settings.css';

const SETTINGS_LINKS = [
  {
    label: 'Profile',
    description: 'Personal information',
    path: '/settings/profile',
    icon: UserRound,
  },
  {
    label: 'Security',
    description: 'Password and protection',
    path: '/settings/security',
    icon: LockKeyhole,
  },
  {
    label: 'Preferences',
    description: 'Workspace experience',
    path: '/settings/preferences',
    icon: SlidersHorizontal,
  },
  {
    label: 'Notifications',
    description: 'Alerts and updates',
    path: '/settings/notifications',
    icon: Bell,
  },
  {
    label: 'Help',
    description: 'Support and guidance',
    path: '/settings/help',
    icon: CircleHelp,
  },
];

export default function SettingsLayout() {
  return (
    <div className="settings-shell">
      <header className="settings-shell__header">
        <span className="settings-eyebrow">ACCOUNT CONTROL CENTER</span>
        <h1>Settings</h1>
        <p>
          Manage your account, security, workspace preferences and
          notifications.
        </p>
      </header>

      <div className="settings-shell__body">
        <aside className="settings-shell__sidebar">
          <span className="settings-shell__label">CONFIGURATION</span>

          <nav aria-label="Settings sections">
            {SETTINGS_LINKS.map(({ label, description, path, icon: Icon }) => (
              <NavLink
                key={path}
                to={path}
                className={({ isActive }) =>
                  `settings-shell__link${isActive ? ' is-active' : ''}`
                }
              >
                <span className="settings-shell__link-icon">
                  <Icon size={16} />
                </span>

                <span className="settings-shell__link-copy">
                  <strong>{label}</strong>
                  <small>{description}</small>
                </span>
              </NavLink>
            ))}
          </nav>

          <div className="settings-shell__sidebar-note">
            <LockKeyhole size={15} />
            <span>Your account settings are protected.</span>
          </div>
        </aside>

        <main className="settings-shell__content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
