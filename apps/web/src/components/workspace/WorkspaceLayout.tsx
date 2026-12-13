import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Command,
  Cpu,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  NavLink,
  Outlet,
  useNavigate,
} from 'react-router-dom';

import { useAuth } from '../../context/AuthContext';
import NotificationCenter from '../notifications/NotificationCenter';
import './WorkspaceLayout.css';

interface NavigationItem {
  label: string;
  description: string;
  path: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

const PRIMARY_NAVIGATION: NavigationItem[] = [
  {
    label: 'Overview',
    description: 'Workspace overview',
    path: '/studio',
    icon: LayoutDashboard,
    end: true,
  },
  {
    label: 'Projects',
    description: 'Your coding projects',
    path: '/projects',
    icon: FolderKanban,
  },
  {
    label: 'Activity',
    description: 'Execution history',
    path: '/activity',
    icon: Activity,
  },
  {
    label: 'Local Agent',
    description: 'Computer and execution bridge',
    path: '/agent',
    icon: Cpu,
  },
];

const SETTINGS_NAVIGATION: NavigationItem[] = [
  {
    label: 'Settings',
    description: 'Account and preferences',
    path: '/settings/profile',
    icon: Settings,
  },
];

function getInitials(email: string): string {
  const localPart = email.split('@')[0] ?? '';

  const parts = localPart
    .split(/[._-]+/)
    .filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  }

  return localPart.slice(0, 2).toUpperCase() || 'KB';
}

export default function WorkspaceLayout() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const accountMenuRef = useRef<HTMLDivElement>(null);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  useEffect(() => {
    if (!accountOpen) return;

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        !accountMenuRef.current?.contains(target)
      ) {
        setAccountOpen(false);
      }
    }

    document.addEventListener('pointerdown', handleOutsidePointerDown);

    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [accountOpen]);

  const email = user?.email ?? 'Account';
  const initials = getInitials(email);
  const avatarUrl = String(user?.user_metadata?.avatar_url ?? '').trim();

  async function handleSignOut() {
    if (signingOut) return;

    setSigningOut(true);
    setSignOutError(null);

    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch (error) {
      setSignOutError(
        error instanceof Error
          ? error.message
          : 'Unable to sign out. Please try again.',
      );
    } finally {
      setSigningOut(false);
    }
  }

  function closeMobileNavigation() {
    setMobileOpen(false);
  }

  function renderNavigation(items: NavigationItem[]) {
    return items.map((item) => {
      const Icon = item.icon;

      return (
        <NavLink
          key={item.path}
          to={item.path}
          end={item.end}
          onClick={closeMobileNavigation}
          title={collapsed ? item.label : undefined}
          className={({ isActive }) =>
            [
              'workspace-nav-link',
              isActive ? 'workspace-nav-link--active' : '',
            ]
              .filter(Boolean)
              .join(' ')
          }
        >
          <span className="workspace-nav-link__icon">
            <Icon size={18} strokeWidth={1.8} />
          </span>

          <span className="workspace-nav-link__content">
            <span className="workspace-nav-link__label">
              {item.label}
            </span>
            <span className="workspace-nav-link__description">
              {item.description}
            </span>
          </span>

          {collapsed ? null : (
            <ChevronRight
              className="workspace-nav-link__chevron"
              size={14}
            />
          )}
        </NavLink>
      );
    });
  }

  return (
    <div
      className={[
        'workspace-shell',
        collapsed ? 'workspace-shell--collapsed' : '',
        mobileOpen ? 'workspace-shell--mobile-open' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="workspace-atmosphere" aria-hidden="true">
        <span className="workspace-atmosphere__orb workspace-atmosphere__orb--violet" />
        <span className="workspace-atmosphere__orb workspace-atmosphere__orb--cyan" />
        <span className="workspace-atmosphere__grid" />
      </div>

      {mobileOpen && (
        <button
          type="button"
          className="workspace-mobile-backdrop"
          aria-label="Close navigation"
          onClick={closeMobileNavigation}
        />
      )}

      <aside className="workspace-sidebar">
        <div className="workspace-sidebar__top">
          <NavLink
            to="/studio"
            className="workspace-brand"
            onClick={closeMobileNavigation}
            aria-label="Kims Bot overview"
          >
            <span className="workspace-brand__mark">
              <Bot size={21} strokeWidth={1.8} />
              <span className="workspace-brand__pulse" />
            </span>

            <span className="workspace-brand__wordmark">
              <span className="workspace-brand__name">
                Kims Bot
              </span>
              <span className="workspace-brand__edition">
                CODING PLATFORM
              </span>
            </span>
          </NavLink>

          <button
            type="button"
            className="workspace-icon-button workspace-sidebar__collapse"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setCollapsed((value) => !value)}
          >
            {collapsed ? (
              <PanelLeftOpen size={17} />
            ) : (
              <PanelLeftClose size={17} />
            )}
          </button>

          <button
            type="button"
            className="workspace-icon-button workspace-sidebar__mobile-close"
            aria-label="Close navigation"
            onClick={closeMobileNavigation}
          >
            <X size={19} />
          </button>
        </div>

        <div className="workspace-sidebar__body">
          <div className="workspace-sidebar__section">
            <div className="workspace-sidebar__section-heading">
              <span>WORKSPACE</span>
              <span className="workspace-sidebar__section-line" />
            </div>

            <nav
              className="workspace-navigation"
              aria-label="Main navigation"
            >
              {renderNavigation(PRIMARY_NAVIGATION)}
            </nav>
          </div>

          <div className="workspace-sidebar__section workspace-sidebar__section--secondary">
            <div className="workspace-sidebar__section-heading">
              <span>CONFIGURATION</span>
              <span className="workspace-sidebar__section-line" />
            </div>

            <nav
              className="workspace-navigation"
              aria-label="Settings navigation"
            >
              {renderNavigation(SETTINGS_NAVIGATION)}
            </nav>
          </div>

          <div className="workspace-sidebar__spacer" />

          <section className="workspace-agent-card">
            <div className="workspace-agent-card__top">
              <span className="workspace-agent-card__icon">
                <Zap size={16} />
              </span>
              <span className="workspace-agent-card__status">
                LOCAL INFRASTRUCTURE
              </span>
            </div>

            <p className="workspace-agent-card__title">
              Your local agent
            </p>

            <p className="workspace-agent-card__description">
              Connect your Windows environment to execute coding tasks.
            </p>

            <NavLink
              to="/studio"
              className="workspace-agent-card__link"
              onClick={closeMobileNavigation}
            >
              Open workspace
              <ChevronRight size={14} />
            </NavLink>
          </section>

          <div className="workspace-sidebar__footer">
            <span className="workspace-sidebar__footer-dot" />
            <span>Independent infrastructure</span>
            <span className="workspace-sidebar__version">v1.0</span>
          </div>
        </div>
      </aside>

      <div className="workspace-main">
        <header className="workspace-topbar">
          <div className="workspace-topbar__left">
            <button
              type="button"
              className="workspace-icon-button workspace-topbar__menu"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </button>

            <div className="workspace-breadcrumb">
              <span className="workspace-breadcrumb__root">
                <Command size={14} />
                KIMS BOT
              </span>
              <ChevronRight size={14} />
              <span className="workspace-breadcrumb__current">
                WORKSPACE
              </span>
            </div>
          </div>

          <div className="workspace-topbar__right">
            <div className="workspace-secure-indicator">
              <ShieldCheck size={14} />
              <span>SECURE SESSION</span>
            </div>

            <NotificationCenter />

            <div className="workspace-account" ref={accountMenuRef}>
              <button
                type="button"
                className={[
                  'workspace-account__trigger',
                  accountOpen ? 'workspace-account__trigger--open' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                onClick={() => setAccountOpen((value) => !value)}
              >
                <span className="workspace-account__avatar">
                  {avatarUrl ? (
                    <img
                      className="workspace-account__avatar-image"
                      src={avatarUrl}
                      alt=""
                    />
                  ) : (
                    initials
                  )}
                </span>

                <span className="workspace-account__identity">
                  <span className="workspace-account__name">
                    {email.split('@')[0]}
                  </span>
                  <span className="workspace-account__email">
                    {email}
                  </span>
                </span>

                <ChevronDown size={15} />
              </button>

              {accountOpen && (
                <>
                  <button
                    type="button"
                    className="workspace-account__dismiss"
                    aria-label="Close account menu"
                    onClick={() => setAccountOpen(false)}
                  />

                  <div
                    className="workspace-account__menu"
                    role="menu"
                  >
                    <div className="workspace-account__menu-heading">
                      <span className="workspace-account__avatar workspace-account__avatar--large">
                        {avatarUrl ? (
                          <img
                            className="workspace-account__avatar-image"
                            src={avatarUrl}
                            alt=""
                          />
                        ) : (
                          initials
                        )}
                      </span>
                      <span>
                        <strong>{email.split('@')[0]}</strong>
                        <small>{email}</small>
                      </span>
                    </div>

                    <div className="workspace-account__menu-divider" />

                    <button
                      type="button"
                      role="menuitem"
                      className="workspace-account__menu-item"
                      onClick={() => {
                        setAccountOpen(false);
                        navigate('/settings/profile');
                      }}
                    >
                      <Settings size={16} />
                      Account settings
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      className="workspace-account__menu-item"
                      onClick={() => {
                        setAccountOpen(false);
                        navigate('/settings/security');
                      }}
                    >
                      <ShieldCheck size={16} />
                      Security
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      className="workspace-account__menu-item"
                      onClick={() => {
                        setAccountOpen(false);
                        navigate('/settings/help');
                      }}
                    >
                      <CircleHelp size={16} />
                      Help and support
                    </button>

                    <div className="workspace-account__menu-divider" />

                    {signOutError && (
                      <p
                        className="workspace-account__error"
                        role="alert"
                      >
                        {signOutError}
                      </p>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      className="workspace-account__menu-item workspace-account__menu-item--danger"
                      disabled={signingOut}
                      onClick={() => void handleSignOut()}
                    >
                      <LogOut size={16} />
                      {signingOut ? 'Signing out…' : 'Sign out'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="workspace-content">
          <Outlet />
        </main>

        <footer className="workspace-footer">
          <span>
            © {new Date().getFullYear()} Kims Bot
          </span>
          <span className="workspace-footer__separator">/</span>
          <span>AI-assisted development infrastructure</span>
          <span className="workspace-footer__spacer" />
          <span className="workspace-footer__secure">
            <ShieldCheck size={13} />
            Private workspace
          </span>
        </footer>
      </div>
    </div>
  );
}
