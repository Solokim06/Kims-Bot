import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react';

import { resetPassword, validatePassword } from '../../lib/auth';
import { getCurrentSession, getSupabase } from '../../lib/supabase';

type RecoveryStatus = 'checking' | 'ready' | 'invalid' | 'success';

export default function ResetPasswordPage() {
  const navigate = useNavigate();

  const [status, setStatus] = useState<RecoveryStatus>('checking');
  const [message, setMessage] = useState(
    'Validating your secure password recovery session...',
  );

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const passwordCheck = validatePassword(password);

  useEffect(() => {
    let active = true;

    async function validateRecoverySession() {
      try {
        const session = await getCurrentSession();

        if (!active) return;

        if (!session) {
          setStatus('invalid');
          setMessage(
            'Your password recovery link is invalid or has expired. Request a new recovery email to continue.',
          );
          return;
        }

        setStatus('ready');
        setMessage(
          'Choose a strong new password for your Kims Bot account.',
        );
      } catch (error) {
        if (!active) return;

        setStatus('invalid');
        setMessage(
          error instanceof Error
            ? error.message
            : 'We could not validate your recovery session.',
        );
      }
    }

    void validateRecoverySession();

    const {
      data: { subscription },
    } = getSupabase().auth.onAuthStateChange((event, session) => {
      if (!active) return;

      if (event === 'SIGNED_OUT' || !session) {
        setStatus('invalid');
        setMessage(
          'Your password recovery session is no longer available. Request a new recovery email.',
        );
      } else if (
        event === 'PASSWORD_RECOVERY' ||
        event === 'SIGNED_IN' ||
        event === 'INITIAL_SESSION'
      ) {
        setStatus('ready');
        setMessage(
          'Choose a strong new password for your Kims Bot account.',
        );
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setFormError('');

      if (status !== 'ready') {
        setFormError(
          'Your recovery session is not valid. Request a new recovery email.',
        );
        return;
      }

      const validation = validatePassword(password);

      if (!validation.valid) {
        setFormError(
          'Your password does not meet all the security requirements.',
        );
        return;
      }

      if (password !== confirmPassword) {
        setFormError('Your passwords do not match.');
        return;
      }

      setSubmitting(true);

      try {
        await resetPassword({
          password,
          confirmPassword,
        });

        setPassword('');
        setConfirmPassword('');
        setStatus('success');
        setMessage(
          'Your password has been updated successfully. You can now sign in using your new password.',
        );
      } catch (error) {
        setFormError(
          error instanceof Error
            ? error.message
            : 'We could not update your password. Please try again.',
        );
      } finally {
        setSubmitting(false);
      }
    },
    [status, password, confirmPassword],
  );

  return (
    <main className="auth-shell auth-recovery-shell">
      <div className="auth-atmosphere" aria-hidden="true">
        <span className="auth-orb auth-orb-violet" />
        <span className="auth-orb auth-orb-cyan" />
        <span className="auth-grid" />
      </div>

      <section className="auth-card auth-recovery-card">
        <Link to="/login" className="auth-back-link">
          <ArrowLeft size={16} />
          <span>Back to sign in</span>
        </Link>

        <div className="auth-brand">
          <div className="auth-brand-mark">
            <LockKeyhole size={21} />
          </div>

          <div className="auth-brand-copy">
            <span>KIMS BOT</span>
            <small>SECURE ACCOUNT ACCESS</small>
          </div>
        </div>

        <div className="auth-heading">
          <span className="auth-card-overline">
            ACCOUNT RECOVERY
          </span>

          <h1>
            {status === 'success'
              ? 'Password updated'
              : 'Create a new password'}
          </h1>

          <p>{message}</p>
        </div>

        {status === 'checking' && (
          <div className="auth-recovery-state">
            <div className="auth-callback-progress">
              <span />
            </div>
            <span>Checking recovery credentials...</span>
          </div>
        )}

        {status === 'invalid' && (
          <div className="auth-recovery-result auth-recovery-result--error">
            <div className="auth-recovery-result-icon">
              <AlertCircle size={23} />
            </div>

            <h2>Recovery link unavailable</h2>

            <p>
              Your recovery session could not be verified. Request a
              fresh password reset link to protect your account.
            </p>

            <Link
              to="/forgot-password"
              className="auth-submit-button"
            >
              Request a new recovery link
            </Link>
          </div>
        )}

        {status === 'success' && (
          <div className="auth-recovery-result auth-recovery-result--success">
            <div className="auth-recovery-result-icon">
              <CheckCircle2 size={25} />
            </div>

            <h2>Your account is secured</h2>

            <p>
              Your new password is active. Use it the next time you
              sign in to Kims Bot.
            </p>

            <button
              type="button"
              className="auth-submit-button"
              onClick={() => navigate('/login', { replace: true })}
            >
              Continue to sign in
            </button>
          </div>
        )}

        {status === 'ready' && (
          <form
            className="auth-form"
            onSubmit={handleSubmit}
            noValidate
          >
            <div className="auth-field">
              <label htmlFor="reset-password">
                New password
              </label>

              <div className="auth-input-wrap">
                <LockKeyhole size={17} />

                <input
                  id="reset-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Enter your new password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setFormError('');
                  }}
                  minLength={12}
                  required
                  disabled={submitting}
                />

                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={
                    showPassword ? 'Hide password' : 'Show password'
                  }
                  disabled={submitting}
                >
                  {showPassword
                    ? <EyeOff size={17} />
                    : <Eye size={17} />}
                </button>
              </div>
            </div>

            {password.length > 0 && (
              <div className="auth-password-strength">
                <div className="auth-password-strength-header">
                  <span>Password strength</span>
                  <span>
                    {passwordCheck.score <= 2
                      ? 'Needs improvement'
                      : passwordCheck.score <= 4
                        ? 'Good'
                        : 'Strong'}
                  </span>
                </div>

                <div className="auth-password-strength-track">
                  {Array.from({ length: 5 }, (_, index) => (
                    <span
                      key={index}
                      className={
                        index < passwordCheck.score
                          ? 'is-active'
                          : ''
                      }
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="auth-password-rules">
              <span className="auth-password-rules-title">
                Password requirements
              </span>

              {[
                {
                  label: 'At least 12 characters',
                  valid: password.length >= 12,
                },
                {
                  label: 'One lowercase and uppercase letter',
                  valid: /[a-z]/.test(password) && /[A-Z]/.test(password),
                },
                {
                  label: 'At least one number',
                  valid: /\d/.test(password),
                },
                {
                  label: 'At least one special character',
                  valid: /[^A-Za-z0-9]/.test(password),
                },
              ].map((rule) => (
                <div
                  key={rule.label}
                  className={`auth-password-rule ${
                    rule.valid ? 'is-valid' : ''
                  }`}
                >
                  <CheckCircle2 size={14} />
                  <span>{rule.label}</span>
                </div>
              ))}
            </div>

            <div className="auth-field">
              <label htmlFor="reset-confirm-password">
                Confirm new password
              </label>

              <div className="auth-input-wrap">
                <LockKeyhole size={17} />

                <input
                  id="reset-confirm-password"
                  type={showConfirmation ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Enter your password again"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setFormError('');
                  }}
                  required
                  disabled={submitting}
                />

                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() =>
                    setShowConfirmation((value) => !value)
                  }
                  aria-label={
                    showConfirmation
                      ? 'Hide confirmation password'
                      : 'Show confirmation password'
                  }
                  disabled={submitting}
                >
                  {showConfirmation
                    ? <EyeOff size={17} />
                    : <Eye size={17} />}
                </button>
              </div>

              {confirmPassword.length > 0 && (
                <span
                  className={`auth-field-hint ${
                    password === confirmPassword
                      ? 'is-valid'
                      : 'is-invalid'
                  }`}
                >
                  {password === confirmPassword
                    ? 'Passwords match'
                    : 'Passwords do not match'}
                </span>
              )}
            </div>

            {formError && (
              <div className="auth-form-error" role="alert">
                <AlertCircle size={16} />
                <span>{formError}</span>
              </div>
            )}

            <button
              type="submit"
              className="auth-submit-button"
              disabled={
                submitting ||
                !passwordCheck.valid ||
                password !== confirmPassword ||
                !confirmPassword
              }
            >
              {submitting ? (
                <>
                  <span className="auth-button-spinner" />
                  Updating password...
                </>
              ) : (
                <>
                  <ShieldCheck size={17} />
                  Update password
                </>
              )}
            </button>
          </form>
        )}

        <div className="auth-security-note">
          <ShieldCheck size={14} />
          <span>Your account credentials are securely managed.</span>
        </div>
      </section>
    </main>
  );
}
