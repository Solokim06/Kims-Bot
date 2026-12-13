import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';

import { useAuth } from '../../context/AuthContext';
import {
  changePassword,
  validatePassword,
} from '../../lib/auth';

import './settings.css';

type PasswordField = 'current' | 'new' | 'confirm';

export default function SecuritySettingsPage() {
  const { user, isEmailVerified } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [visibleFields, setVisibleFields] = useState<
    Record<PasswordField, boolean>
  >({
    current: false,
    new: false,
    confirm: false,
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const passwordValidation = validatePassword(newPassword);

  function toggleVisibility(field: PasswordField) {
    setVisibleFields((previous) => ({
      ...previous,
      [field]: !previous[field],
    }));
  }

  function clearMessages() {
    setError('');
    setSuccess('');
  }

  async function handlePasswordChange(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    clearMessages();

    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }

    if (!passwordValidation.valid) {
      setError(passwordValidation.errors.join(' '));
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('The new password and confirmation do not match.');
      return;
    }

    if (currentPassword === newPassword) {
      setError('Your new password must be different from the current password.');
      return;
    }

    setSaving(true);

    try {
      await changePassword(
        currentPassword,
        newPassword,
        confirmPassword,
      );

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');

      setSuccess(
        'Your password has been changed successfully.',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to change your password.',
      );
    } finally {
      setSaving(false);
    }
  }

  function renderPasswordField(
    field: PasswordField,
    label: string,
    value: string,
    setter: (value: string) => void,
    autoComplete: string,
  ) {
    const visible = visibleFields[field];

    return (
      <label className="settings-field">
        <div className="settings-input-wrap settings-floating-field">
          <KeyRound size={16} />

          <input
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(event) => {
              setter(event.target.value);
              clearMessages();
            }}
            placeholder=" "
            autoComplete={autoComplete}
            required
          />

          <span className="settings-floating-label">{label}</span>

          <button
            type="button"
            className="settings-password-toggle"
            aria-label={
              visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`
            }
            onClick={() => toggleVisibility(field)}
          >
            {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </label>
    );
  }

  const requirements = [
    {
      label: 'At least 12 characters',
      passed: newPassword.length >= 12,
    },
    {
      label: 'At least one lowercase letter',
      passed: /[a-z]/.test(newPassword),
    },
    {
      label: 'At least one uppercase letter',
      passed: /[A-Z]/.test(newPassword),
    },
    {
      label: 'At least one number',
      passed: /\d/.test(newPassword),
    },
    {
      label: 'At least one special character',
      passed: /[^A-Za-z0-9]/.test(newPassword),
    },
  ];

  return (
    <div className="settings-page">
      <header className="settings-page__header">
        <div>
          <span className="settings-eyebrow">ACCOUNT PROTECTION</span>
          <h1>Security</h1>
          <p>
            Protect your Kims Bot account with strong credentials
            and verified account access.
          </p>
        </div>
      </header>

      {error && (
        <div className="settings-alert settings-alert--error" role="alert">
          <AlertCircle size={17} />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="settings-alert settings-alert--success" role="status">
          <CheckCircle2 size={17} />
          <span>{success}</span>
        </div>
      )}

      <div className="settings-layout">
        <section className="settings-card">
          <div className="settings-card__heading">
            <div className="settings-card__heading-icon">
              <LockKeyhole size={18} />
            </div>

            <div>
              <h2>Change password</h2>
              <p>
                Confirm your existing password before setting a new one.
              </p>
            </div>
          </div>

          <form
            className="settings-security-form"
            onSubmit={handlePasswordChange}
          >
            {renderPasswordField(
              'current',
              'Current password',
              currentPassword,
              setCurrentPassword,
              'current-password',
            )}

            {renderPasswordField(
              'new',
              'New password',
              newPassword,
              setNewPassword,
              'new-password',
            )}

            {newPassword.length > 0 && (
              <div className="settings-password-strength">
                <div className="settings-password-strength__header">
                  <span>Password requirements</span>
                  <strong>
                    {passwordValidation.score}/5
                  </strong>
                </div>

                <div className="settings-password-strength__track">
                  {requirements.map((requirement, index) => (
                    <span
                      key={requirement.label}
                      className={
                        requirement.passed
                          ? 'is-filled'
                          : ''
                      }
                      style={{
                        transitionDelay: `${index * 35}ms`,
                      }}
                    />
                  ))}
                </div>

                <ul>
                  {requirements.map((requirement) => (
                    <li
                      key={requirement.label}
                      className={
                        requirement.passed
                          ? 'is-valid'
                          : ''
                      }
                    >
                      <CheckCircle2 size={13} />
                      {requirement.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {renderPasswordField(
              'confirm',
              'Confirm new password',
              confirmPassword,
              setConfirmPassword,
              'new-password',
            )}

            {confirmPassword.length > 0 && (
              <div
                className={
                  confirmPassword === newPassword
                    ? 'settings-password-match is-valid'
                    : 'settings-password-match is-invalid'
                }
              >
                {confirmPassword === newPassword
                  ? 'Your passwords match.'
                  : 'Your passwords do not match yet.'}
              </div>
            )}

            <div className="settings-form-footer">
              <span>
                Your current password is verified before the update.
              </span>

              <button
                type="submit"
                className="settings-primary-button"
                disabled={
                  saving ||
                  !currentPassword ||
                  !newPassword ||
                  !confirmPassword ||
                  !passwordValidation.valid ||
                  newPassword !== confirmPassword
                }
              >
                {saving ? (
                  <LoaderCircle
                    size={16}
                    className="settings-spin"
                  />
                ) : (
                  <ShieldCheck size={16} />
                )}

                {saving ? 'Updating password...' : 'Update password'}
              </button>
            </div>
          </form>
        </section>

        <aside className="settings-side-column">
          <section className="settings-card">
            <div className="settings-card__heading">
              <div className="settings-card__heading-icon settings-card__heading-icon--cyan">
                <ShieldCheck size={18} />
              </div>

              <div>
                <h2>Security status</h2>
                <p>Current account protection details.</p>
              </div>
            </div>

            <div className="settings-detail-row">
              <span>Signed-in account</span>
              <strong>
                {user?.email || 'Unavailable'}
              </strong>
            </div>

            <div className="settings-detail-row">
              <span>Email verification</span>
              <strong
                className={
                  isEmailVerified
                    ? 'is-positive'
                    : 'is-warning'
                }
              >
                {isEmailVerified ? 'Verified' : 'Pending'}
              </strong>
            </div>

            <div className="settings-detail-row">
              <span>Password protection</span>
              <strong className="is-positive">
                Enabled
              </strong>
            </div>
          </section>

          <section className="settings-info-card settings-security-info">
            <ShieldAlert size={19} />

            <strong>Keep your account secure</strong>

            <p>
              Use a unique password that you do not reuse on
              other services. Never share your password or
              authentication credentials.
            </p>

            <p>
              Password changes require your existing password
              to be verified again.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
