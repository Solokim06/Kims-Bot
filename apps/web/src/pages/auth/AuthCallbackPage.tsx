import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';

import { getSupabase } from '../../lib/supabase';

type CallbackStatus = 'processing' | 'success' | 'error';

function getSafeDestination(value: string | null): string {
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\')
  ) {
    return '/studio';
  }

  try {
    const destination = new URL(value, window.location.origin);

    if (
      destination.origin !== window.location.origin ||
      ['/login', '/register', '/forgot-password', '/verify-email'].includes(
        destination.pathname,
      )
    ) {
      return '/studio';
    }

    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return '/studio';
  }
}

export default function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [status, setStatus] = useState<CallbackStatus>('processing');
  const [message, setMessage] = useState(
    'Securely completing your authentication...',
  );

  useEffect(() => {
    let active = true;
    let settled = false;
    let timeoutId: number | undefined;

    const supabase = getSupabase();
    const destination = getSafeDestination(searchParams.get('next'));

    function cleanupTimer() {
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
        timeoutId = undefined;
      }
    }

    function completeAuthentication() {
      if (!active || settled) return;

      settled = true;
      cleanupTimer();

      setStatus('success');
      setMessage('Your authentication has been verified. Redirecting...');

      navigate(destination, { replace: true });
    }

    function failAuthentication(reason: string) {
      if (!active || settled) return;

      settled = true;
      cleanupTimer();

      setStatus('error');
      setMessage(reason);
    }

    // Subscribe FIRST. Supabase may complete the PKCE exchange and emit
    // SIGNED_IN while the initial session check is still running.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active || settled || !session) return;

      if (
        event === 'SIGNED_IN' ||
        event === 'INITIAL_SESSION' ||
        event === 'TOKEN_REFRESHED'
      ) {
        completeAuthentication();
      }
    });

    const callbackError =
      searchParams.get('error_description') ||
      searchParams.get('error');

    if (callbackError) {
      failAuthentication(
        searchParams.get('error_description') ||
          'The authentication provider could not complete your request.',
      );
    } else {
      // Allow Supabase's automatic PKCE callback processing to finish.
      timeoutId = window.setTimeout(() => {
        failAuthentication(
          'We could not establish your secure session. Your link may have expired. Please request a fresh link or sign in again.',
        );
      }, 20000);

      async function restoreCallbackSession() {
        try {
          const { data, error } = await supabase.auth.getSession();

          if (!active || settled) return;

          if (error) {
            failAuthentication(
              'We could not verify your authentication session. Please request a new link and try again.',
            );
            return;
          }

          if (data.session) {
            completeAuthentication();
          }

          // If there is no session yet, keep listening for the
          // SIGNED_IN event while Supabase processes the callback.
        } catch {
          if (!active || settled) return;

          failAuthentication(
            'An authentication error occurred. Please try again.',
          );
        }
      }

      void restoreCallbackSession();
    }

    return () => {
      active = false;
      cleanupTimer();
      subscription.unsubscribe();
    };
  }, [navigate, searchParams]);

  return (
    <main className="auth-shell auth-callback-shell">
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-orb auth-orb-violet" />
        <span className="auth-orb auth-orb-cyan" />
        <span className="auth-grid" />
      </div>

      <section className="auth-callback-card">
        <div
          className={`auth-callback-icon auth-callback-icon--${status}`}
        >
          {status === 'processing' && <ShieldCheck size={27} />}
          {status === 'success' && <CheckCircle2 size={27} />}
          {status === 'error' && <AlertCircle size={27} />}
        </div>

        <span className="auth-card-overline">
          KIMS BOT SECURE ACCESS
        </span>

        <h1>
          {status === 'processing' && 'Verifying your account'}
          {status === 'success' && 'You’re authenticated'}
          {status === 'error' && 'Authentication failed'}
        </h1>

        <p>{message}</p>

        {status === 'processing' && (
          <div className="auth-callback-progress">
            <span />
          </div>
        )}

        {status === 'error' && (
          <Link to="/login" className="auth-submit-button auth-callback-link">
            Return to sign in
          </Link>
        )}

        <div className="auth-security-note">
          <ShieldCheck size={14} />
          <span>Secure authentication powered by Supabase.</span>
        </div>
      </section>
    </main>
  );
}
