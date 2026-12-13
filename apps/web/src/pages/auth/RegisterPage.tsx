import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRound,
} from 'lucide-react';

import {
  signUp,
  validatePassword,
} from '../../lib/auth';

export default function RegisterPage() {
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const passwordValidation = validatePassword(password);
  const passwordsMatch =
    confirmPassword.length > 0 && password === confirmPassword;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    if (!acceptedTerms) {
      setError('You must agree to the Terms of Service and Privacy Policy to create an account.');
      return;
    }

    if (!passwordValidation.valid) {
      setError(passwordValidation.errors.join(' '));
      return;
    }

    if (password !== confirmPassword) {
      setError('Your passwords do not match.');
      return;
    }

    setIsSubmitting(true);

    try {
      const result = await signUp({
        fullName,
        email,
        password,
        confirmPassword,
      });

      if (result.requiresVerification) {
        const verificationEmail = email.trim().toLowerCase();

        // Keep only the destination email so refreshes retain the
        // verification context without asking the user to type it again.
        window.sessionStorage.setItem(
          'kimsbot.pending-verification-email',
          verificationEmail,
        );

        navigate('/verify-email', {
          replace: true,
          state: { email: verificationEmail },
        });
        return;
      }

      navigate('/studio', { replace: true });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Your account could not be created. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-shell register-shell">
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

      <section className="register-main">
        <div className="register-intro">
          <div className="auth-eyebrow">
            <span className="auth-eyebrow-dot" />
            YOUR DEVELOPMENT WORKSPACE
          </div>

          <h1>
            Build something
            <br />
            <span>extraordinary.</span>
          </h1>

          <p className="auth-intro-description">
            Create your Kims Bot account and bring AI-assisted
            development into your local workflow.
          </p>

          <div className="register-benefits">
            <div>
              <CheckCircle2 size={17} />
              <span>Plan and organize software projects</span>
            </div>
            <div>
              <CheckCircle2 size={17} />
              <span>Connect your local VS Code agent</span>
            </div>
            <div>
              <CheckCircle2 size={17} />
              <span>Keep control of local project execution</span>
            </div>
          </div>

          <div className="register-trust">
            <ShieldCheck size={17} />
            <span>Secure account authentication and verification</span>
          </div>
        </div>

        <div className="auth-card register-card">
          <div className="auth-card-heading">
            <div className="auth-card-icon">
              <UserRound size={20} />
            </div>
            <div>
              <span className="auth-card-overline">GET STARTED</span>
              <h2>Create your account</h2>
              <p>Set up your secure development identity.</p>
            </div>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            <div className="auth-input-wrap auth-floating-field register-floating-field">
              <UserRound size={17} className="auth-input-icon" />
              <input
                id="register-name"
                name="name"
                type="text"
                autoComplete="name"
                placeholder=" "
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                minLength={2}
                maxLength={80}
                required
                disabled={isSubmitting}
              />
              <label className="auth-floating-label" htmlFor="register-name">Full name</label>
            </div>

            <div className="auth-input-wrap auth-floating-field register-floating-field register-floating-field--spaced">
              <Mail size={17} className="auth-input-icon" />
              <input
                id="register-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder=" "
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={isSubmitting}
              />
              <label className="auth-floating-label" htmlFor="register-email">Email address</label>
            </div>

            <div className="auth-input-wrap auth-floating-field register-floating-field register-floating-field--spaced">
              <LockKeyhole size={17} className="auth-input-icon" />
              <input
                id="register-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder=" "
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                disabled={isSubmitting}
              />
              <label className="auth-floating-label" htmlFor="register-password">Password</label>
              <button
                type="button"
                className="auth-password-toggle"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>

            {password.length > 0 && (
              <div className="register-password-rules">
                <div className="register-password-score">
                  <span>Password strength</span>
                  <span>{passwordValidation.score}/5</span>
                </div>
                <div className="register-strength-track">
                  <span
                    style={{
                      width: `${passwordValidation.score * 20}%`,
                    }}
                    data-score={passwordValidation.score}
                  />
                </div>
                <div className="register-rule-list">
                  {[
                    {
                      label: 'At least 12 characters',
                      valid: password.length >= 12,
                    },
                    {
                      label: 'Lowercase and uppercase letters',
                      valid: /[a-z]/.test(password) && /[A-Z]/.test(password),
                    },
                    {
                      label: 'At least one number',
                      valid: /[0-9]/.test(password),
                    },
                    {
                      label: 'At least one special character',
                      valid: /[^A-Za-z0-9]/.test(password),
                    },
                  ].map((rule) => (
                    <div
                      className={`register-rule ${rule.valid ? 'is-valid' : ''}`}
                      key={rule.label}
                    >
                      <Check size={12} />
                      <span>{rule.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="auth-input-wrap auth-floating-field register-floating-field register-floating-field--spaced">
              <LockKeyhole size={17} className="auth-input-icon" />
              <input
                id="register-confirm"
                name="confirmPassword"
                type={showConfirmation ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder=" "
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                disabled={isSubmitting}
              />
              <label className="auth-floating-label" htmlFor="register-confirm">Confirm password</label>
              <button
                type="button"
                className="auth-password-toggle"
                onClick={() => setShowConfirmation((value) => !value)}
                aria-label={
                  showConfirmation ? 'Hide confirmation' : 'Show confirmation'
                }
              >
                {showConfirmation ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>

            {confirmPassword.length > 0 && (
              <p
                className={`register-match-note ${passwordsMatch ? 'is-valid' : 'is-invalid'}`}
              >
                {passwordsMatch
                  ? 'Passwords match.'
                  : 'Passwords do not match yet.'}
              </p>
            )}

            <label className="register-terms-control">
              <input
                type="checkbox"
                name="acceptedTerms"
                checked={acceptedTerms}
                onChange={(event) => setAcceptedTerms(event.target.checked)}
                disabled={isSubmitting}
                required
              />
              <span className="register-terms-checkbox" aria-hidden="true" />
              <span className="register-terms-copy">
                I agree to the{' '}
                <Link to="/terms" target="_blank" rel="noreferrer">
                  Terms of Service
                </Link>
                {' '}and{' '}
                <Link to="/privacy" target="_blank" rel="noreferrer">
                  Privacy Policy
                </Link>
                .
              </span>
            </label>

            {error && (
              <div className="auth-alert auth-alert-error" role="alert">
                <span className="auth-alert-icon">!</span>
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              className="auth-submit-button register-submit"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <span className="auth-spinner" />
                  Creating your account...
                </>
              ) : (
                <>
                  Create account
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>


          <div className="auth-security-note">
            <ShieldCheck size={14} />
            <span>Your password is securely managed by Supabase Auth.</span>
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
          SECURE REGISTRATION
        </span>
      </footer>
    </main>
  );
}
