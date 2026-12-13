import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock3,
  Code2,
  Monitor,
  Moon,
  Save,
  ShieldCheck,
  Sparkles,
  Volume2,
  Zap,
  Gauge,
  Accessibility,
} from 'lucide-react';

import './settings.css';

type TypingPace = 'slow' | 'balanced' | 'fast';
type InteractionMode = 'assisted' | 'controlled' | 'autonomous';

interface Preferences {
  compactMode: boolean;
  animationsEnabled: boolean;
  reducedMotion: boolean;
  desktopNotifications: boolean;
  emailNotifications: boolean;
  projectCompletionAlerts: boolean;
  securityAlerts: boolean;
  soundEffects: boolean;
  typingPace: TypingPace;
  thinkingPauseSeconds: number;
  interactionMode: InteractionMode;
}

const STORAGE_KEY = 'kimsbot.user.preferences';

const DEFAULT_PREFERENCES: Preferences = {
  compactMode: false,
  animationsEnabled: true,
  reducedMotion: false,
  desktopNotifications: false,
  emailNotifications: true,
  projectCompletionAlerts: true,
  securityAlerts: true,
  soundEffects: false,
  typingPace: 'balanced',
  thinkingPauseSeconds: 10,
  interactionMode: 'assisted',
};

const TYPING_PACES: Array<{
  value: TypingPace;
  label: string;
  description: string;
}> = [
  {
    value: 'slow',
    label: 'Slow',
    description: 'More deliberate editor operations.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    description: 'A practical pace for everyday development.',
  },
  {
    value: 'fast',
    label: 'Fast',
    description: 'Quicker editor operations where appropriate.',
  },
];

const INTERACTION_MODES: Array<{
  value: InteractionMode;
  label: string;
  description: string;
}> = [
  {
    value: 'assisted',
    label: 'Assisted',
    description:
      'Request approval before sensitive or potentially destructive operations.',
  },
  {
    value: 'controlled',
    label: 'Controlled automation',
    description:
      'Execute approved tasks with validation, permission checks and recovery safeguards.',
  },
  {
    value: 'autonomous',
    label: 'Autonomous',
    description:
      'Execute within configured permissions, safety boundaries and resource limits.',
  },
];

function isTypingPace(value: unknown): value is TypingPace {
  return value === 'slow' || value === 'balanced' || value === 'fast';
}

function isInteractionMode(value: unknown): value is InteractionMode {
  return (
    value === 'assisted' ||
    value === 'controlled' ||
    value === 'autonomous'
  );
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function loadPreferences(): Preferences {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);

    if (!stored) {
      return DEFAULT_PREFERENCES;
    }

    const parsed: unknown = JSON.parse(stored);

    if (!parsed || typeof parsed !== 'object') {
      return DEFAULT_PREFERENCES;
    }

    const value = parsed as Record<string, unknown>;

    return {
      compactMode: isBoolean(value.compactMode)
        ? value.compactMode
        : DEFAULT_PREFERENCES.compactMode,

      animationsEnabled: isBoolean(value.animationsEnabled)
        ? value.animationsEnabled
        : DEFAULT_PREFERENCES.animationsEnabled,

      reducedMotion: isBoolean(value.reducedMotion)
        ? value.reducedMotion
        : DEFAULT_PREFERENCES.reducedMotion,

      desktopNotifications: isBoolean(value.desktopNotifications)
        ? value.desktopNotifications
        : DEFAULT_PREFERENCES.desktopNotifications,

      emailNotifications: isBoolean(value.emailNotifications)
        ? value.emailNotifications
        : DEFAULT_PREFERENCES.emailNotifications,

      projectCompletionAlerts: isBoolean(value.projectCompletionAlerts)
        ? value.projectCompletionAlerts
        : DEFAULT_PREFERENCES.projectCompletionAlerts,

      securityAlerts: isBoolean(value.securityAlerts)
        ? value.securityAlerts
        : DEFAULT_PREFERENCES.securityAlerts,

      soundEffects: isBoolean(value.soundEffects)
        ? value.soundEffects
        : DEFAULT_PREFERENCES.soundEffects,

      typingPace: isTypingPace(value.typingPace)
        ? value.typingPace
        : DEFAULT_PREFERENCES.typingPace,

      thinkingPauseSeconds:
        typeof value.thinkingPauseSeconds === 'number' &&
        Number.isFinite(value.thinkingPauseSeconds)
          ? Math.min(45, Math.max(0, Math.round(value.thinkingPauseSeconds / 5) * 5))
          : DEFAULT_PREFERENCES.thinkingPauseSeconds,

      interactionMode: isInteractionMode(value.interactionMode)
        ? value.interactionMode
        : DEFAULT_PREFERENCES.interactionMode,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

interface PreferenceToggleProps {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

function PreferenceToggle({
  title,
  description,
  checked,
  onChange,
  disabled = false,
}: PreferenceToggleProps) {
  return (
    <label className={`preferences-toggle${disabled ? ' is-disabled' : ''}`}>
      <span className="preferences-toggle__copy">
        <strong>{title}</strong>
        <span>{description}</span>
      </span>

      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />

      <span className="preferences-toggle__switch" aria-hidden="true" />
    </label>
  );
}

export default function PreferencesSettingsPage() {
  const [preferences, setPreferences] = useState<Preferences>(
    DEFAULT_PREFERENCES,
  );

  const [savedPreferences, setSavedPreferences] = useState<Preferences>(
    DEFAULT_PREFERENCES,
  );

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const loaded = loadPreferences();

    setPreferences(loaded);
    setSavedPreferences(loaded);
  }, []);

  useEffect(() => {
    const root = document.documentElement;

    if (preferences.reducedMotion) {
      root.dataset.kimsbotReducedMotion = 'true';
    } else {
      delete root.dataset.kimsbotReducedMotion;
    }

    return () => {
      delete root.dataset.kimsbotReducedMotion;
    };
  }, [preferences.reducedMotion]);

  const hasChanges =
    JSON.stringify(preferences) !== JSON.stringify(savedPreferences);

  function updatePreference<K extends keyof Preferences>(
    key: K,
    value: Preferences[K],
  ) {
    setPreferences((current) => ({
      ...current,
      [key]: value,
    }));

    setMessage('');
    setError('');
  }

  async function handleDesktopNotifications(enabled: boolean) {
    if (
      enabled &&
      typeof window !== 'undefined' &&
      'Notification' in window
    ) {
      const permission = await Notification.requestPermission();

      if (permission !== 'granted') {
        setError(
          permission === 'denied'
            ? 'Desktop notifications are blocked in your browser. Allow them in your browser site settings first.'
            : 'Desktop notification permission was not granted.',
        );
        return;
      }
    } else if (
      enabled &&
      typeof window !== 'undefined' &&
      !('Notification' in window)
    ) {
      setError('This browser does not support desktop notifications.');
      return;
    }

    updatePreference('desktopNotifications', enabled);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setSaving(true);
    setMessage('');
    setError('');

    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(preferences),
      );

      setSavedPreferences(preferences);
      setMessage('Your preferences have been saved on this browser.');
    } catch {
      setError(
        'Your browser could not save these preferences. Check its storage settings and try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  function resetPreferences() {
    setPreferences(DEFAULT_PREFERENCES);
    setMessage('');
    setError('');
  }

  return (
    <div className="settings-page preferences-page">
      <header className="settings-page__header">
        <div>
          <span className="settings-eyebrow">
            WORKSPACE CONFIGURATION
          </span>

          <h1>Preferences</h1>

          <p>
            Adjust how Kims Bot looks, behaves, and keeps you informed.
          </p>
        </div>

        <div className="preferences-page__header-icon">
          <Sparkles size={20} />
        </div>
      </header>

      {message && (
        <div className="settings-alert settings-alert--success" role="status">
          <CheckCircle2 size={17} />
          <span>{message}</span>
        </div>
      )}

      {error && (
        <div className="settings-alert settings-alert--error" role="alert">
          <Bell size={17} />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="preferences-grid">
          <div className="preferences-main">
            <section className="settings-card preferences-card">
              <div className="settings-card__heading">
                <div className="settings-card__heading-icon">
                  <Monitor size={18} />
                </div>

                <div>
                  <h2>Appearance</h2>
                  <p>Choose how your workspace is presented.</p>
                </div>
              </div>

              <div className="preferences-theme">
                <div className="preferences-theme__preview">
                  <div className="preferences-theme__preview-top">
                    <span />
                    <span />
                    <span />
                  </div>

                  <div className="preferences-theme__preview-body">
                    <div />
                    <div />
                    <div />
                  </div>
                </div>

                <div className="preferences-theme__details">
                  <div className="preferences-theme__title">
                    <Moon size={16} />
                    <strong>Dark appearance</strong>
                  </div>

                  <p>
                    Kims Bot currently uses its signature dark workspace
                    appearance.
                  </p>

                  <span className="preferences-static-label">
                    CURRENT THEME
                  </span>
                </div>
              </div>

              <div className="preferences-divider" />

              <PreferenceToggle
                title="Compact workspace"
                description="Reduce spacing in lists and workspace panels."
                checked={preferences.compactMode}
                onChange={(value) => updatePreference('compactMode', value)}
              />

              <PreferenceToggle
                title="Interface animations"
                description="Enable subtle transitions and motion effects."
                checked={preferences.animationsEnabled}
                onChange={(value) =>
                  updatePreference('animationsEnabled', value)
                }
              />

              <PreferenceToggle
                title="Reduced motion"
                description="Minimize nonessential movement, transitions and visual effects."
                checked={preferences.reducedMotion}
                onChange={(value) =>
                  updatePreference('reducedMotion', value)
                }
              />

              <p className="preferences-field-hint">
                Your operating system's reduced-motion accessibility setting
                is also respected.
              </p>
            </section>

            <section className="settings-card preferences-card">
              <div className="settings-card__heading">
                <div className="settings-card__heading-icon settings-card__heading-icon--cyan">
                  <Bell size={18} />
                </div>

                <div>
                  <h2>Notifications</h2>
                  <p>Choose which updates you want to receive.</p>
                </div>
              </div>

              <PreferenceToggle
                title="Desktop notifications"
                description="Allow this browser to display Kims Bot notifications."
                checked={preferences.desktopNotifications}
                onChange={handleDesktopNotifications}
              />

              <PreferenceToggle
                title="Email notifications"
                description="Save your preference for future account email alerts."
                checked={preferences.emailNotifications}
                onChange={(value) =>
                  updatePreference('emailNotifications', value)
                }
              />

              <div className="preferences-divider" />

              <PreferenceToggle
                title="Project completion alerts"
                description="Notify me when a coding project finishes."
                checked={preferences.projectCompletionAlerts}
                onChange={(value) =>
                  updatePreference('projectCompletionAlerts', value)
                }
              />

              <PreferenceToggle
                title="Security alerts"
                description="Keep security-related alerts enabled."
                checked={preferences.securityAlerts}
                onChange={(value) =>
                  updatePreference('securityAlerts', value)
                }
              />
            </section>

            <section className="settings-card preferences-card">
              <div className="settings-card__heading">
                <div className="settings-card__heading-icon settings-card__heading-icon--violet">
                  <Gauge size={18} />
                </div>

                <div>
                  <h2>Agent interaction</h2>
                  <p>
                    Configure how the local coding agent performs editor
                    operations.
                  </p>
                </div>
              </div>

              <div className="preferences-control-group">
                <div className="preferences-control-heading">
                  <div>
                    <strong>Typing pace</strong>
                    <p>
                      Controls the pace of supported editor typing operations.
                    </p>
                  </div>

                  <Code2 size={17} />
                </div>

                <div
                  className="preferences-choice-grid preferences-choice-grid--three"
                  role="group"
                  aria-label="Typing pace"
                >
                  {TYPING_PACES.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`preferences-choice${preferences.typingPace === option.value ? ' is-active' : ''}`}
                      aria-pressed={preferences.typingPace === option.value}
                      onClick={() =>
                        updatePreference('typingPace', option.value)
                      }
                    >
                      <strong>{option.label}</strong>
                      <span>{option.description}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="preferences-divider" />

              <div className="preferences-control-group">
                <div className="preferences-control-heading">
                  <div>
                    <strong>Thinking pauses</strong>
                    <p>
                      Optional pauses between genuine planning, coding and
                      review stages.
                    </p>
                  </div>

                  <Clock3 size={17} />
                </div>

                <div className="preferences-range-heading">
                  <label htmlFor="thinking-pause">
                    Pause duration
                  </label>

                  <strong>
                    {preferences.thinkingPauseSeconds === 0
                      ? 'Disabled'
                      : `${preferences.thinkingPauseSeconds} seconds`}
                  </strong>
                </div>

                <input
                  id="thinking-pause"
                  className="preferences-range"
                  type="range"
                  min="0"
                  max="45"
                  step="5"
                  value={preferences.thinkingPauseSeconds}
                  onChange={(event) =>
                    updatePreference(
                      'thinkingPauseSeconds',
                      Number(event.target.value),
                    )
                  }
                />

                <div className="preferences-range-labels">
                  <span>0 seconds</span>
                  <span>45 seconds</span>
                </div>

                <p className="preferences-field-hint">
                  These pauses are pacing controls, not a substitute for
                  actual reasoning, validation or user approval.
                </p>
              </div>

              <div className="preferences-divider" />

              <div className="preferences-control-group">
                <div className="preferences-control-heading">
                  <div>
                    <strong>Interaction mode</strong>
                    <p>
                      Choose how much autonomy the agent has within your
                      configured permissions.
                    </p>
                  </div>

                  <ShieldCheck size={17} />
                </div>

                <div className="preferences-mode-list">
                  {INTERACTION_MODES.map((option) => (
                    <label
                      key={option.value}
                      className={`preferences-mode-option${preferences.interactionMode === option.value ? ' is-active' : ''}`}
                    >
                      <input
                        type="radio"
                        name="interactionMode"
                        value={option.value}
                        checked={
                          preferences.interactionMode === option.value
                        }
                        onChange={() =>
                          updatePreference('interactionMode', option.value)
                        }
                      />

                      <span className="preferences-mode-option__indicator" />

                      <span className="preferences-mode-option__copy">
                        <strong>{option.label}</strong>
                        <span>{option.description}</span>
                      </span>
                    </label>
                  ))}
                </div>

                <p className="preferences-field-hint">
                  All modes remain subject to server-side authorization,
                  device permissions and safety restrictions. Autonomous
                  mode does not bypass those controls.
                </p>
              </div>
            </section>

            <section className="settings-card preferences-card">
              <div className="settings-card__heading">
                <div className="settings-card__heading-icon settings-card__heading-icon--violet">
                  <Volume2 size={18} />
                </div>

                <div>
                  <h2>Interface feedback</h2>
                  <p>Fine-tune feedback while working.</p>
                </div>
              </div>

              <PreferenceToggle
                title="Sound effects"
                description="Enable interface sound feedback when supported."
                checked={preferences.soundEffects}
                onChange={(value) => updatePreference('soundEffects', value)}
              />
            </section>
          </div>

          <aside className="preferences-aside">
            <section className="settings-info-card preferences-info-card">
              <div className="preferences-info-icon">
                <ShieldCheck size={19} />
              </div>

              <strong>Your preferences stay private</strong>

              <p>
                These settings are currently stored in this browser on this
                device. They are not yet synchronized with your Kims Bot
                account.
              </p>
            </section>

            <section className="settings-info-card preferences-info-card">
              <div className="preferences-info-icon preferences-info-icon--violet">
                <Sparkles size={19} />
              </div>

              <strong>Designed around your workflow</strong>

              <p>
                Typing pace, execution pauses and interaction mode will
                configure the local agent when its settings integration is
                connected.
              </p>
            </section>

            <section className="settings-info-card preferences-info-card">
              <div className="preferences-info-icon preferences-info-icon--cyan">
                <Accessibility size={19} />
              </div>

              <strong>Accessibility and control</strong>

              <p>
                Reduced motion minimizes nonessential visual effects.
                Essential execution, validation and security checks remain
                enabled.
              </p>
            </section>

            <section className="settings-info-card preferences-info-card">
              <div className="preferences-info-icon preferences-info-icon--violet">
                <Zap size={19} />
              </div>

              <strong>Notification delivery</strong>

              <p>
                Saving an alert preference does not activate a remote
                notification service. Delivery will be connected when the
                backend notification system is implemented.
              </p>
            </section>
          </aside>
        </div>

        <div className="preferences-actions">
          <button
            type="button"
            className="settings-secondary-button"
            onClick={resetPreferences}
            disabled={!hasChanges || saving}
          >
            Reset changes
          </button>

          <button
            type="submit"
            className="settings-primary-button"
            disabled={!hasChanges || saving}
          >
            <Save size={16} />
            {saving ? 'Saving...' : 'Save preferences'}
          </button>
        </div>
      </form>
    </div>
  );
}
