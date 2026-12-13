import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  LockKeyhole,
  Mail,
  ShieldCheck,
} from 'lucide-react';

import { requestPasswordReset } from '../../lib/auth';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSent, setIsSent] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError('');
    setIsSubmitting(true);

    try {
      await requestPasswordReset(email);

      setIsSent(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'We could not process your request. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-shell recovery-shell">
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-orb auth-orb-violet" />
        <span className="auth-orb auth-orb-cyan" />
        <span className="auth-grid" />
      </div>

      <header className="auth-topbar">
        <Link to="/" className="auth-brand" aria-label="Kims Bot home">
          <span className="auth-brand-mark">
            <LockKeyhole size={20} />
          </span>
          <span className="auth-brand-name">
            KIMS<span>BOT</span>
          </span>
        </Link>

      </header>

      <section className="recovery-main">
        <div className="auth-card recovery-card">
          <div className="recovery-icon">
            {isSent ? (
              <CheckCircle2 size={26} />
            ) : (
              <Mail size={26} />
            )}
          </div>

          <span className="auth-card-overline recovery-overline">
            ACCOUNT RECOVERY
          </span>

          <h1>
            {isSent ? (
              <>
                Check your <span>inbox.</span>
              </>
            ) : (
              <>
                Forgot your <span>password?</span>
              </>
            )}
          </h1>

          <p className="recovery-description">
            {isSent
              ? 'If an account exists for this email address, a password recovery link will arrive shortly. Follow the instructions in that email to securely reset your password.'
              : 'It happens. Enter the email address associated with your Kims Bot account and we will send you a secure password recovery link.'}
          </p>

          {!isSent ? (
            <form className="auth-form recovery-form" onSubmit={handleSubmit}>
              <div className="auth-input-wrap auth-floating-field">
                <Mail size={17} className="auth-input-icon" />
                <input
                  id="recovery-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder=" "
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setError('');
                  }}
                  required
                  disabled={isSubmitting}
                />
                <label className="auth-floating-label" htmlFor="recovery-email">
                  Email address
                </label>
              </div>

              {error && (
                <div className="auth-alert auth-alert-error" role="alert">
                  <span className="auth-alert-icon">!</span>
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                className="auth-submit-button recovery-submit"
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <span className="auth-spinner" />
                    Sending recovery link...
                  </>
                ) : (
                  <>
                    Send recovery link
                    <ArrowRight size={17} />
                  </>
                )}
              </button>
            </form>
          ) : (
            <div className="recovery-success-panel" role="status">
              <CheckCircle2 size={18} />
              <div>
                <strong>Recovery request submitted</strong>
                <span>
                  Check your inbox and spam folder for the recovery email.
                </span>
              </div>
            </div>
          )}

          <div className="recovery-security-note">
            <ShieldCheck size={16} />
            <span>
              Password recovery links are handled securely through
              Supabase authentication.
            </span>
          </div>

          {isSent && (
            <button
              type="button"
              className="recovery-another-button"
              onClick={() => {
                setIsSent(false);
                setError('');
              }}
            >
              Try another email address
            </button>
          )}

          <div className="recovery-divider" />

          <Link to="/login" className="recovery-back-link">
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
          SECURE ACCOUNT RECOVERY
        </span>
      </footer>
    </main>
  );
}
