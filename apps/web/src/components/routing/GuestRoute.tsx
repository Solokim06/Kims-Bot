import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { isSupabaseConfigured } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';

interface RedirectState {
  from?: string | {
    pathname?: string;
    search?: string;
    hash?: string;
  };
}

function getSafeRedirect(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !value.startsWith('/') ||
      value.startsWith('//') || value.includes('\\')) {
    return fallback;
  }

  try {
    const destination = new URL(value, window.location.origin);

    if (
      destination.origin !== window.location.origin ||
      ['/login', '/register', '/forgot-password', '/verify-email'].includes(
        destination.pathname,
      )
    ) {
      return fallback;
    }

    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return fallback;
  }
}

export function GuestRoute({ redirectTo = '/studio' }: { redirectTo?: string }) {
  const location = useLocation();
  const { session, isLoading, isEmailVerified, user } = useAuth();

  if (isLoading) {
    return (
      <main className="auth-guard">
        <div className="auth-guard__loader" role="status" aria-live="polite">
          <span className="auth-guard__spinner" />
          <span>Checking account session</span>
        </div>
      </main>
    );
  }

  if (!isSupabaseConfigured) {
    return (
      <main className="auth-guard">
        <section className="auth-guard__message" role="alert">
          <span className="auth-guard__eyebrow">CONFIGURATION REQUIRED</span>
          <h1>Account access is unavailable</h1>
          <p>
            Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY before
            using account access.
          </p>
        </section>
      </main>
    );
  }

  if (session && !isEmailVerified) {
    if (location.pathname === '/verify-email') {
      return <Outlet />;
    }

    return (
      <Navigate
        to="/verify-email"
        replace
        state={{ email: user?.email ?? '' }}
      />
    );
  }

  if (session) {
    const state = location.state as RedirectState | null;
    const from = state?.from;

    const requestedPath = typeof from === 'string'
      ? from
      : from?.pathname
        ? `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`
        : null;

    return (
      <Navigate
        to={getSafeRedirect(requestedPath, redirectTo)}
        replace
      />
    );
  }

  return <Outlet />;
}

export default GuestRoute;
