import './settings.css';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  LoaderCircle,
  Mail,
  Save,
  ShieldCheck,
  UserRound,
} from 'lucide-react';

import { useAuth } from '../../context/AuthContext';
import {
  getAccountProfile,
  updateAccount,
} from '../../lib/auth';

import type { UserProfile } from '../../types';
import { getSupabase } from '../../lib/supabase';

export default function ProfileSettingsPage() {
  const { user, isEmailVerified, refreshSession } = useAuth();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [fullName, setFullName] = useState(
    String(user?.user_metadata?.full_name ?? ''),
  );
  const [avatarUrl, setAvatarUrl] = useState(
    String(user?.user_metadata?.avatar_url ?? ''),
  );
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreview('');
      return;
    }

    const previewUrl = URL.createObjectURL(avatarFile);
    setAvatarPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [avatarFile]);

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      setLoading(true);
      setError('');

      try {
        const result = await getAccountProfile();

        if (!active) return;

        if (result) {
          setProfile(result);
          setFullName(result.fullName || '');
          setAvatarUrl(result.avatarUrl || '');
        }
      } catch (err) {
        if (!active) return;

        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load your profile.',
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadProfile();

    return () => {
      active = false;
    };
  }, []);

  function handleAvatarSelection(event: React.ChangeEvent<HTMLInputElement>) {
    const selectedFile = event.target.files?.[0];
    event.target.value = '';

    if (!selectedFile) return;

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];

    if (!allowedTypes.includes(selectedFile.type)) {
      setError('Choose a JPG, PNG, or WebP image.');
      return;
    }

    if (selectedFile.size > 5 * 1024 * 1024) {
      setError('Your profile photo must be 5 MB or smaller.');
      return;
    }

    setError('');
    setSuccess('');
    setAvatarFile(selectedFile);
    setAvatarRemoved(false);
  }

  function handleRemoveAvatar() {
    setAvatarFile(null);
    setAvatarUrl('');
    setAvatarRemoved(true);
    setAvatarPreview('');
    setError('');
    setSuccess('');
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const normalizedName = fullName.trim();

    if (normalizedName.length < 2 || normalizedName.length > 80) {
      setError('Your name must contain between 2 and 80 characters.');
      return;
    }

    if (avatarFile && !user?.id) {
      setError('Your account session is unavailable. Please sign in again.');
      return;
    }

    setSaving(true);

    let uploadedPath = '';
    let accountUpdated = false;

    try {
      let finalAvatarUrl = avatarUrl.trim();

      if (avatarRemoved) {
        finalAvatarUrl = '';
      }

      if (avatarFile) {
        const extensionByType: Record<string, string> = {
          'image/jpeg': 'jpg',
          'image/png': 'png',
          'image/webp': 'webp',
        };

        const extension = extensionByType[avatarFile.type];

        if (!extension) {
          throw new Error('Choose a JPG, PNG, or WebP image.');
        }

        const supabase = getSupabase();
        uploadedPath = `${user!.id}/${crypto.randomUUID()}.${extension}`;

        const { error: uploadError } = await supabase.storage
          .from('avatars')
          .upload(uploadedPath, avatarFile, {
            cacheControl: '3600',
            contentType: avatarFile.type,
            upsert: false,
          });

        if (uploadError) throw uploadError;

        finalAvatarUrl = supabase.storage
          .from('avatars')
          .getPublicUrl(uploadedPath).data.publicUrl;
      }

      if (avatarFile || avatarRemoved) {
        await updateAccount({
          fullName: normalizedName,
          avatarUrl: finalAvatarUrl,
        });
      } else {
        await updateAccount({ fullName: normalizedName });
      }

      accountUpdated = true;
      await refreshSession();

      setAvatarUrl(finalAvatarUrl);
      setAvatarFile(null);
      setAvatarRemoved(false);
      setSuccess('Your profile has been updated successfully.');
    } catch (err) {
      if (uploadedPath && !accountUpdated) {
        try {
          await getSupabase().storage.from('avatars').remove([uploadedPath]);
        } catch {
          // Keep the original upload error visible.
        }
      }

      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update your profile.',
      );
    } finally {
      setSaving(false);
    }
  }

  const previewImageUrl = avatarPreview || (avatarRemoved ? '' : avatarUrl);
  const email = user?.email || profile?.email || '';
  const createdAt =
    user?.created_at || profile?.createdAt || '';

  return (
    <div className="settings-page">
      <header className="settings-page__header">
        <div>
          <span className="settings-eyebrow">ACCOUNT SETTINGS</span>
          <h1>Your profile</h1>
          <p>
            Manage your personal information and the details
            associated with your Kims Bot account.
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
        <section className="settings-card settings-profile-card">
          <div className="settings-card__heading">
            <div className="settings-card__heading-icon">
              <UserRound size={18} />
            </div>
            <div>
              <h2>Personal information</h2>
              <p>Update your account identity and profile details.</p>
            </div>
          </div>

          {loading ? (
            <div className="settings-loading">
              <LoaderCircle size={21} className="settings-spin" />
              Loading your profile...
            </div>
          ) : (
            <form onSubmit={handleSave}>
              <div className="settings-avatar-preview">
                {previewImageUrl ? (
                  <img
                    src={previewImageUrl}
                    alt="Profile photo preview"
                    onError={(event) => {
                      event.currentTarget.style.display = 'none';
                    }}
                  />
                ) : (
                  <span>
                    {fullName.trim()
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((part) => part[0] || '')
                      .join('')
                      .toUpperCase() || 'KB'}
                  </span>
                )}

                <div className="settings-avatar-preview__identity">
                  <strong>{fullName || 'Your name'}</strong>
                  <small>
                    {avatarFile
                      ? 'New photo selected'
                      : previewImageUrl
                        ? 'Account profile photo'
                        : 'No profile photo selected'}
                  </small>
                  <div className="settings-avatar-actions">
                    <input
                      ref={fileInputRef}
                      className="settings-avatar-file-input"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleAvatarSelection}
                      aria-label="Choose a profile photo"
                    />
                    <button
                      type="button"
                      className="settings-avatar-upload-button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={saving}
                    >
                      <Camera size={15} />
                      {previewImageUrl ? 'Change photo' : 'Upload photo'}
                    </button>
                    {previewImageUrl && (
                      <button
                        type="button"
                        className="settings-avatar-remove-button"
                        onClick={handleRemoveAvatar}
                        disabled={saving}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <small className="settings-avatar-hint">
                    JPG, PNG or WebP · Maximum 5 MB
                  </small>
                </div>
              </div>

              <label className="settings-field">
                <span>Full name</span>
                <div className="settings-input-wrap">
                  <UserRound size={16} />
                  <input
                    type="text"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    placeholder="Enter your full name"
                    minLength={2}
                    maxLength={80}
                    autoComplete="name"
                    required
                  />
                </div>
                <small>Visible as your account identity.</small>
              </label>

              <label className="settings-field">
                <span>Email address</span>
                <div className="settings-input-wrap settings-input-wrap--readonly">
                  <Mail size={16} />
                  <input
                    type="email"
                    value={email}
                    readOnly
                    aria-readonly="true"
                  />
                  <ShieldCheck
                    size={16}
                    className={
                      isEmailVerified
                        ? 'settings-verified-icon'
                        : 'settings-unverified-icon'
                    }
                  />
                </div>
                <small>
                  {isEmailVerified
                    ? 'Your email address is verified.'
                    : 'Your email address has not been verified.'}
                </small>
              </label>

              <div className="settings-form-footer">
                <span>Changes are saved to your authenticated account.</span>
                <button
                  type="submit"
                  className="settings-primary-button"
                  disabled={saving}
                >
                  {saving ? (
                    <LoaderCircle size={16} className="settings-spin" />
                  ) : (
                    <Save size={16} />
                  )}
                  {saving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          )}
        </section>

        <aside className="settings-side-column">
          <section className="settings-card">
            <div className="settings-card__heading">
              <div className="settings-card__heading-icon settings-card__heading-icon--cyan">
                <ShieldCheck size={18} />
              </div>
              <div>
                <h2>Account status</h2>
                <p>Your authentication information.</p>
              </div>
            </div>

            <div className="settings-detail-row">
              <span>Email verification</span>
              <strong className={isEmailVerified ? 'is-positive' : 'is-warning'}>
                {isEmailVerified ? 'Verified' : 'Pending'}
              </strong>
            </div>

            <div className="settings-detail-row">
              <span>Authentication</span>
              <strong>Supabase Auth</strong>
            </div>

            <div className="settings-detail-row">
              <span>Account ID</span>
              <code>{user?.id ? `${user.id.slice(0, 8)}…` : 'Unavailable'}</code>
            </div>

            <div className="settings-detail-row">
              <span>Member since</span>
              <strong>
                {createdAt
                  ? new Date(createdAt).toLocaleDateString()
                  : 'Unavailable'}
              </strong>
            </div>
          </section>

          <section className="settings-info-card">
            <ShieldCheck size={19} />
            <strong>Your account security</strong>
            <p>
              Keep your email address secure and use a strong,
              unique password. You can manage your password
              in Security settings.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
