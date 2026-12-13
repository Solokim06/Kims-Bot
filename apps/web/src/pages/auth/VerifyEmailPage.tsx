import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

import { resendVerificationEmail } from '../../lib/auth';

interface VerificationLocationState {
  email?: string;
}

const RESEND_COOLDOWN = 60;
const PENDING_EMAIL_KEY = 'kimsbot.pending-verification-email';

export default function VerifyEmailPage() {
  const location = useLocation();
  const routeState = location.state as VerificationLocationState | null;

  const [email] = useState(() => {
    const routeEmail = routeState?.email?.trim().toLowerCase();

    if (routeEmail) {
      window.sessionStorage.setItem(PENDING_EMAIL_KEY, routeEmail);
      return routeEmail;
    }

    return (
      window.sessionStorage
        .getItem(PENDING_EMAIL_KEY)
        ?.trim()
        .toLowerCase() ?? ''
    );
  });

  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [isSending, setIsSending] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (remainingSeconds <= 0) return;

    const timer = window.setTimeout(() => {
      setRemainingSeconds((current) => Math.max(0, current - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [remainingSeconds]);

  async function handleResend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!email || isSending || remainingSeconds > 0) return;

    setErrorMessage('');
    setSuccessMessage('');
    setIsSending(true);

    try {
      await resendVerificationEmail(email);

      setSuccessMessage(
        'A new verification link has been sent. Check your inbox.',
      );
      setRemainingSeconds(RESEND_COOLDOWN);
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'We could not send the verification email. Please try again.',
      );
    } finally {
      setIsSending(false);
    }
  }

  return (
    <main className="auth-shell verification-shell">
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-orb auth-orb-violet" />
        <span className="auth-orb auth-orb-cyan" />
        <span className="auth-grid" />
      </div>

      <header className="auth-topbar">
        <Link to="/" className="auth-brand" aria-label="Kims Bot home">
          <span className="auth-brand-mark">
            <ShieldCheck size={20} />
          </span>
          <span className="auth-brand-name">
            KIMS<span>BOT</span>
          </span>
        </Link>
      </header>

      <section className="verification-main">
        <div className="verification-card">
          <div className="verification-illustration">
            <div className="verification-ring verification-ring-outer" />
            <div className="verification-ring verification-ring-inner" />
            <div className="verification-mail-icon">
              <Mail size={34} strokeWidth={1.5} />
            </div>
            <span className="verification-spark verification-spark-one" />
            <span className="verification-spark verification-spark-two" />
            <span className="verification-spark verification-spark-three" />
          </div>

          <div className="verification-eyebrow">
            <span />
            ONE MORE STEP
          </div>

          <h1>
            Check your <span>inbox.</span>
          </h1>

          <p className="verification-description">
            {email
              ? 'Your account has been created. Open the verification link sent to this email address to confirm your account and continue to your Kims Bot workspace.'
              : 'There is no pending verification email in this browser session. Start registration to create your account and receive a verification link.'}
          </p>

          {email ? (
            <>
              <div className="verification-email-display">
                <span className="verification-email-icon">
                  <Mail size={17} />
                </span>
                <span className="verification-email-value">{email}</span>
                <span className="verification-email-status">
                  <span />
                  PENDING
                </span>
              </div>

              <form className="verification-form" onSubmit={handleResend}>
                {errorMessage && (
                  <div className="auth-alert auth-alert-error" role="alert">
                    <span className="auth-alert-icon">!</span>
                    <span>{errorMessage}</span>
                  </div>
                )}

                {successMessage && (
                  <div className="auth-alert auth-alert-success" role="status">
                    <CheckCircle2 size={16} />
                    <span>{successMessage}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="auth-submit-button verification-submit"
                  disabled={isSending || remainingSeconds > 0}
                >
                  {isSending ? (
                    <>
                      <span className="auth-spinner" />
                      Sending verification email...
                    </>
                  ) : remainingSeconds > 0 ? (
                    <>
                      <RefreshCw size={16} />
                      Resend available in {remainingSeconds}s
                    </>
                  ) : (
                    <>
                      Resend verification email
                      <ArrowRight size={17} />
                    </>
                  )}
                </button>
              </form>

              <div className="verification-help">
                <div className="verification-help-icon">
                  <ShieldCheck size={17} />
                </div>
                <div>
                  <strong>Can't find the email?</strong>
                  <p>
                    Check your spam or junk folder. The verification link
                    expires according to your authentication provider's
                    settings.
                  </p>
                </div>
              </div>
            </>
          ) : (
            <div className="verification-missing">
              <div className="verification-missing-icon">
                <Mail size={19} />
              </div>
              <div>
                <strong>No pending verification</strong>
                <p>
                  Register first. After account creation, this screen will
                  display the address that received your verification link.
                </p>
              </div>
              <Link to="/register" className="auth-submit-button">
                Create an account
                <ArrowRight size={17} />
              </Link>
            </div>
          )}

          <div className="verification-divider" />

          <Link to="/login" className="verification-back-link">
            <ArrowLeft size={15} />
            Back to sign in
          </Link>
        </div>
      </section>

      <footer className="auth-footer">
        <span>© {new Date().getFullYear()} Kims Bot</span>
        <span className="auth-footer-divider">·</span>
        <span>AI-powered development workspace</span>
        <span className="auth-footer-spacer" />
        <span className="auth-footer-environment">
          <span />
          EMAIL VERIFICATION
        </span>
      </footer>
    </main>
  );
}
