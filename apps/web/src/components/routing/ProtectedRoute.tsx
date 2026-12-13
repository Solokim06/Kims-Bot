import { Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Bot,
  Database,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { isSupabaseConfigured } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import './ProtectedRoute.css';

export function ProtectedRoute() {
  const location = useLocation();
  const { session, isLoading, isEmailVerified, user } = useAuth();

  if (isLoading) {
    return (
      <main className="auth-guard">
        <div className="auth-guard__atmosphere" aria-hidden="true">
          <span className="auth-guard__orb auth-guard__orb--violet" />
          <span className="auth-guard__orb auth-guard__orb--cyan" />
          <span className="auth-guard__grid" />
        </div>

        <section className="auth-guard__card auth-guard__loading">
          <div className="auth-guard__brand">
            <span className="auth-guard__brand-icon">
              <Bot size={21} />
            </span>
            <span>KIMS <strong>BOT</strong></span>
          </div>

          <span className="auth-guard__loader" aria-hidden="true" />

          <h1>Securing your workspace</h1>
          <p>Restoring your authenticated session.</p>
          <span className="auth-guard__loading-label">
            <ShieldCheck size={13} />
            SECURE SESSION INITIALIZATION
          </span>
        </section>
      </main>
    );
  }

  if (!isSupabaseConfigured) {
    return (
      <main className="auth-guard">
        <div className="auth-guard__atmosphere" aria-hidden="true">
          <span className="auth-guard__orb auth-guard__orb--violet" />
          <span className="auth-guard__orb auth-guard__orb--cyan" />
          <span className="auth-guard__grid" />
        </div>

        <header className="auth-guard__topbar">
          <a className="auth-guard__brand" href="/" aria-label="Kims Bot home">
            <span className="auth-guard__brand-icon">
              <Bot size={21} />
            </span>
            <span>KIMS <strong>BOT</strong></span>
          </a>

          <span className="auth-guard__environment">
            <span />
            LOCAL DEVELOPMENT
          </span>
        </header>

        <section className="auth-guard__content">
          <div className="auth-guard__card">
            <div className="auth-guard__status-row">
              <span className="auth-guard__status-icon">
                <AlertTriangle size={22} />
              </span>
              <span className="auth-guard__status">
                <span />
                SETUP INCOMPLETE
              </span>
            </div>

            <span className="auth-guard__eyebrow">
              AUTHENTICATION CONFIGURATION
            </span>

            <h1>
              Your workspace is
              <span> almost ready.</span>
            </h1>

            <p className="auth-guard__description">
              Kims Bot is running, but secure account access has not been
              connected yet. Configure your Supabase project to activate
              authentication and unlock the workspace.
            </p>

            <div className="auth-guard__divider" />

            <div className="auth-guard__requirements-heading">
              <div>
                <span className="auth-guard__section-label">
                  REQUIRED CONFIGURATION
                </span>
                <span className="auth-guard__section-description">
                  Two environment variables are needed.
                </span>
              </div>
              <ShieldCheck size={19} />
            </div>

            <div className="auth-guard__requirements">
              <div className="auth-guard__requirement">
                <span className="auth-guard__requirement-icon">
                  <Database size={17} />
                </span>
                <span className="auth-guard__requirement-copy">
                  <strong>Supabase project URL</strong>
                  <code>VITE_SUPABASE_URL</code>
                </span>
                <span className="auth-guard__requirement-state">
                  <AlertTriangle size={14} />
                  Missing
                </span>
              </div>

              <div className="auth-guard__requirement">
                <span className="auth-guard__requirement-icon">
                  <KeyRound size={17} />
                </span>
                <span className="auth-guard__requirement-copy">
                  <strong>Supabase public anon key</strong>
                  <code>VITE_SUPABASE_ANON_KEY</code>
                </span>
                <span className="auth-guard__requirement-state">
                  <AlertTriangle size={14} />
                  Missing
                </span>
              </div>
            </div>

            <details className="auth-guard__instructions">
              <summary>How to configure the environment</summary>
              <div>
                <p>
                  Open the web application's environment file and enter
                  the public project URL and anon key from your Supabase
                  project settings.
                </p>
                <p>
                  Save the file and restart the Vite development server
                  for the changes to take effect.
                </p>
                  <span className="auth-guard__file-label">
                    apps/web/.env
                  </span>
              </div>
            </details>

            <div className="auth-guard__security-note">
              <ShieldCheck size={17} />
              <span>
                Your workspace remains protected. Authentication is never
                bypassed when configuration is missing.
              </span>
            </div>
          </div>

          <footer className="auth-guard__footer">
            <span>KIMS BOT <span>·</span> AUTONOMOUS DEVELOPMENT PLATFORM</span>
            <span>SECURE BY DESIGN</span>
          </footer>
        </section>
      </main>
    );
  }

  if (!session) {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: {
            pathname: location.pathname,
            search: location.search,
            hash: location.hash,
          },
        }}
      />
    );
  }

  if (!isEmailVerified) {
    return (
      <Navigate
        to="/verify-email"
        replace
        state={{ email: user?.email ?? '' }}
      />
    );
  }

  return <Outlet />;
}

export default ProtectedRoute;
