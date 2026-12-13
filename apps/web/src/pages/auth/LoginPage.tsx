import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';

import {
  signIn,
  signInWithGoogle,
} from '../../lib/auth';

interface LocationState {
  from?: {
    pathname?: string;
    search?: string;
    hash?: string;
  };
}

function getSafeLoginRedirect(state: LocationState | null): string {
  const from = state?.from;

  if (!from?.pathname || !from.pathname.startsWith('/') ||
      from.pathname.startsWith('//') || from.pathname.includes('\\')) {
    return '/studio';
  }

  try {
    const destination = new URL(
      `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`,
      window.location.origin,
    );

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

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();

  const locationState = location.state as LocationState | null;
  const redirectTo = getSafeLoginRedirect(locationState);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');
    setIsSubmitting(true);

    try {
      const result = await signIn({
        email,
        password,
        rememberMe,
      });

      setSuccess(result.message);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to sign in. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGoogleSignIn() {
    setError('');
    setIsGoogleSubmitting(true);

    try {
      await signInWithGoogle(rememberMe);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Google sign-in could not be started.',
      );
      setIsGoogleSubmitting(false);
    }
  }

  return (
    <main className="auth-shell login-shell">
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-orb auth-orb-violet" />
        <span className="auth-orb auth-orb-cyan" />
        <span className="auth-grid" />
      </div>

      <header className="auth-topbar">
        <Link to="/" className="auth-brand" aria-label="Kims Bot home">
          <span className="auth-brand-mark">
            <Terminal size={21} strokeWidth={2.2} />
          </span>
          <span className="auth-brand-name">
            KIMS<span>BOT</span>
          </span>
        </Link>

      </header>

      <section className="auth-main">
        <div className="auth-intro">
          <div className="auth-eyebrow">
            <span className="auth-eyebrow-dot" />
            LOCAL-FIRST AI DEVELOPMENT
          </div>

          <h1>
            Your next build
            <br />
            starts <span>here.</span>
          </h1>

          <p className="auth-intro-description">
            Sign in to your development workspace and continue
            building with your AI coding agent.
          </p>

          <div className="auth-feature-list">
            <div className="auth-feature">
              <span className="auth-feature-icon">
                <Fingerprint size={17} />
              </span>
              <div>
                <strong>Local-first execution</strong>
                <span>Your projects stay on your machine.</span>
              </div>
            </div>

            <div className="auth-feature">
              <span className="auth-feature-icon">
                <ShieldCheck size={17} />
              </span>
              <div>
                <strong>Controlled agent access</strong>
                <span>Keep control over what your agent changes.</span>
              </div>
            </div>

            <div className="auth-feature">
              <span className="auth-feature-icon">
                <Sparkles size={17} />
              </span>
              <div>
                <strong>AI-assisted development</strong>
                <span>Move from project plans to working code.</span>
              </div>
            </div>
          </div>

          <div className="auth-status-note">
            <span className="auth-status-indicator" />
            <span>Development workspace access</span>
            <span className="auth-status-separator">/</span>
            <span className="auth-status-muted">Secure session</span>
          </div>
        </div>

        <div className="auth-card">
          <div className="auth-card-heading">
            <div className="auth-card-icon">
              <LockKeyhole size={20} />
            </div>

            <div>
              <span className="auth-card-overline">WELCOME BACK</span>
              <h2>Sign in to Kims Bot</h2>
              <p>Enter your account details to continue.</p>
            </div>
          </div>

          <button
            type="button"
            className="auth-google-button"
            onClick={handleGoogleSignIn}
            disabled={isGoogleSubmitting || isSubmitting}
          >
            {isGoogleSubmitting ? (
              <span className="auth-spinner" />
            ) : (
              <GoogleMark />
            )}
            <span>
              {isGoogleSubmitting
                ? 'Connecting to Google...'
                : 'Continue with Google'}
            </span>
          </button>

          <div className="auth-divider">
            <span />
            <span>OR CONTINUE WITH EMAIL</span>
            <span />
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            <div className="auth-input-wrap auth-floating-field">
              <Mail size={17} className="auth-input-icon" />
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder=" "
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={isSubmitting || isGoogleSubmitting}
              />
              <label className="auth-floating-label" htmlFor="login-email">
                Email address
              </label>
            </div>

            <div className="auth-password-heading">
              <label className="auth-label" htmlFor="login-password">
                Password
              </label>

              <Link to="/forgot-password" className="auth-forgot-link">
                Forgot password?
              </Link>
            </div>

            <div className="auth-input-wrap auth-floating-field">
              <LockKeyhole size={17} className="auth-input-icon" />
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder=" "
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                disabled={isSubmitting || isGoogleSubmitting}
              />
              <label className="auth-floating-label" htmlFor="login-password">
                Password
              </label>

              <button
                type="button"
                className="auth-password-toggle"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? (
                  <EyeOff size={17} />
                ) : (
                  <Eye size={17} />
                )}
              </button>
            </div>

            <label className="auth-remember-control">
              <input
                type="checkbox"
                name="rememberMe"
                checked={rememberMe}
                onChange={(event) => setRememberMe(event.target.checked)}
                disabled={isSubmitting || isGoogleSubmitting}
              />
              <span className="auth-remember-checkbox" aria-hidden="true" />
              <span className="auth-remember-label">Remember me</span>
            </label>

            {error && (
              <div className="auth-alert auth-alert-error" role="alert">
                <span className="auth-alert-icon">!</span>
                <span>{error}</span>
              </div>
            )}

            {success && (
              <div className="auth-alert auth-alert-success" role="status">
                <CheckCircle2 size={16} />
                <span>{success}</span>
              </div>
            )}

            <button
              type="submit"
              className="auth-submit-button"
              disabled={isSubmitting || isGoogleSubmitting}
            >
              {isSubmitting ? (
                <>
                  <span className="auth-spinner" />
                  Signing in...
                </>
              ) : (
                <>
                  Sign in to workspace
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>

          <p className="auth-card-footer">
            Don't have an account?{' '}
            <Link to="/register">Create one</Link>
          </p>

          <div className="auth-security-note">
            <ShieldCheck size={14} />
            <span>Your session is protected by secure authentication.</span>
          </div>
        </div>
      </section>

      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} Kims Bot</span>
        <span className="auth-footer-divider">·</span>
        <span>AI-powered development workspace</span>
        <span className="auth-footer-spacer" />
        <span className="auth-footer-environment">
          <span />
          SECURE ACCESS
        </span>
      </footer>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 48 48"
      fill="none"
    >
      <path
        fill="#4285F4"
        d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z"
      />
      <path
        fill="#34A853"
        d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.6-5.1c-1.8 1.2-4 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z"
      />
      <path
        fill="#FBBC05"
        d="M12.6 27.6a12 12 0 0 1 0-7.2v-5.3H5.8a20 20 0 0 0 0 17.8l6.8-5.3Z"
      />
      <path
        fill="#EA4335"
        d="M24 11.9c3 0 5.7 1 7.8 3.1l5.8-5.8C34.1 5.9 29.5 4 24 4A20 20 0 0 0 5.8 15.1l6.8 5.3c1.6-4.9 6.1-8.5 11.4-8.5Z"
      />
    </svg>
  );
}
