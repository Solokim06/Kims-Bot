import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Laptop,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';

import { useAgentPairing } from '../../hooks/useAgentPairing';

import './AgentPairingPanel.css';

function formatExpiry(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Expiry unavailable';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function getPlatformIcon(platform: string) {
  const value = platform.toLowerCase();

  if (
    value.includes('android') ||
    value.includes('ios') ||
    value.includes('mobile')
  ) {
    return Smartphone;
  }

  if (
    value.includes('windows') ||
    value.includes('mac') ||
    value.includes('linux') ||
    value.includes('desktop')
  ) {
    return Laptop;
  }

  return Monitor;
}

export default function AgentPairingPanel() {
  const {
    session,
    phase,
    error,
    isPolling,
    start,
    approve,
    cancel,
    refresh,
    reset,
  } = useAgentPairing();

  const device = session?.device;
  const DeviceIcon = device ? getPlatformIcon(device.platform) : Monitor;


  return (
    <div className="secure-pairing">
      <div className="secure-pairing__intro">
        <div className="secure-pairing__shield">
          <ShieldCheck size={21} />
        </div>

        <div className="secure-pairing__intro-copy">
          <span className="secure-pairing__eyebrow">
            DEVICE AUTHENTICATION
          </span>
          <h3>Secure device pairing</h3>
          <p>
            Connect this browser to your local Kims Bot agent through a
            temporary, backend-managed approval session.
          </p>
        </div>
      </div>

      {phase === 'idle' && (
        <div className="secure-pairing__start">
          <div className="secure-pairing__illustration" aria-hidden="true">
            <div className="secure-pairing__orbit secure-pairing__orbit--outer" />
            <div className="secure-pairing__orbit secure-pairing__orbit--inner" />
            <div className="secure-pairing__device-icon">
              <Monitor size={29} />
            </div>
            <div className="secure-pairing__connection-dot">
              <LockKeyhole size={13} />
            </div>
          </div>

          <h4>Connect a trusted computer</h4>
          <p>
            Start a temporary pairing session. Your local agent will identify
            itself, and you will review the device before granting access.
          </p>

          <button
            type="button"
            className="secure-pairing__primary"
            onClick={() => void start()}
          >
            <LockKeyhole size={15} />
            Start secure pairing
            <ArrowRight size={15} />
          </button>
        </div>
      )}

      {phase === 'creating' && (
        <div className="secure-pairing__state" aria-live="polite">
          <LoaderCircle className="secure-pairing__spinner" size={28} />
          <h4>Creating secure session</h4>
          <p>
            Requesting a temporary pairing session from the authenticated
            service.
          </p>
        </div>
      )}

      {phase === 'awaiting_agent' && (
        <div className="secure-pairing__state" aria-live="polite">
          <div className="secure-pairing__waiting-icon">
            <Monitor size={25} />
          </div>

          <span className="secure-pairing__status">
            <span className="secure-pairing__status-dot" />
            WAITING FOR DEVICE
          </span>

          <h4>Waiting for your local agent</h4>
          <p>
            Keep Kims Bot running on the computer you want to connect. When
            it identifies itself, its details will appear here for review.
          </p>

          {session && (
            <div className="secure-pairing__expiry">
              <Clock3 size={14} />
              <span>Session expires: {formatExpiry(session.expiresAt)}</span>
            </div>
          )}

          <div className="secure-pairing__polling">
            <span className="secure-pairing__pulse" />
            {isPolling ? 'Checking for your device…' : 'Listening for device discovery'}
          </div>

          <button
            type="button"
            className="secure-pairing__secondary"
            onClick={() => void refresh()}
            disabled={isPolling}
          >
            <RefreshCw size={14} />
            Check now
          </button>

          <button
            type="button"
            className="secure-pairing__text-button"
            onClick={() => void cancel()}
          >
            Cancel pairing
          </button>
        </div>
      )}

      {phase === 'review' && device && (
        <div className="secure-pairing__review" aria-live="polite">
          <div className="secure-pairing__review-heading">
            <span className="secure-pairing__status secure-pairing__status--review">
              <span className="secure-pairing__status-dot" />
              APPROVAL REQUIRED
            </span>
            <h4>A device wants to connect</h4>
            <p>
              Verify that this is your computer before granting access to
              your Kims Bot workspace.
            </p>
          </div>

          <div className="secure-pairing__device">
            <div className="secure-pairing__device-icon">
              <DeviceIcon size={23} />
            </div>

            <div className="secure-pairing__device-details">
              <strong>{device.name}</strong>
              <span>{device.platform}</span>
              {device.hostname && (
                <span className="secure-pairing__hostname">
                  Host: {device.hostname}
                </span>
              )}
            </div>

            <span className="secure-pairing__verified-label">
              <ShieldCheck size={13} />
              Detected
            </span>
          </div>

          <div className="secure-pairing__metadata">
            {device.agentVersion && (
              <div>
                <span>Agent version</span>
                <strong>{device.agentVersion}</strong>
              </div>
            )}

            {typeof device.extensionInstalled === 'boolean' && (
              <div>
                <span>VS Code extension</span>
                <strong>
                  {device.extensionInstalled ? 'Detected' : 'Not detected'}
                </strong>
              </div>
            )}

            <div>
              <span>Session expiry</span>
              <strong>{formatExpiry(session.expiresAt)}</strong>
            </div>
          </div>

          <div className="secure-pairing__warning">
            <LockKeyhole size={15} />
            <p>
              Only approve this device if you initiated the connection and
              recognise its identity.
            </p>
          </div>

          <button
            type="button"
            className="secure-pairing__primary"
            onClick={() => void approve()}
          >
            <ShieldCheck size={15} />
            Approve this device
            <ArrowRight size={15} />
          </button>

          <button
            type="button"
            className="secure-pairing__text-button"
            onClick={() => void cancel()}
          >
            Cancel and deny connection
          </button>
        </div>
      )}

      {phase === 'approving' && (
        <div className="secure-pairing__state" aria-live="polite">
          <LoaderCircle className="secure-pairing__spinner" size={28} />
          <h4>Registering approved device</h4>
          <p>
            Confirming your approval with the secure pairing service.
          </p>
        </div>
      )}

      {phase === 'cancelling' && (
        <div className="secure-pairing__state" aria-live="polite">
          <LoaderCircle className="secure-pairing__spinner" size={28} />
          <h4>Cancelling pairing session</h4>
          <p>
            Revoking this temporary approval request with the secure
            pairing service. Please wait.
          </p>
        </div>
      )}

      {phase === 'approved' && (
        <div className="secure-pairing__terminal" aria-live="polite">
          <div className="secure-pairing__terminal-icon secure-pairing__terminal-icon--success">
            <CheckCircle2 size={25} />
          </div>
          <span className="secure-pairing__status secure-pairing__status--success">
            APPROVAL CONFIRMED
          </span>
          <h4>Device approved</h4>
          <p>
            {device?.name ?? 'Your device'} has been approved by the pairing
            service. The local agent connection must still confirm its
            authenticated status before this browser is shown as connected.
          </p>
          <button
            type="button"
            className="secure-pairing__secondary"
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} />
            Refresh approval status
          </button>
        </div>
      )}

      {phase === 'rejected' && (
        <div className="secure-pairing__terminal" aria-live="polite">
          <div className="secure-pairing__terminal-icon secure-pairing__terminal-icon--error">
            <XCircle size={25} />
          </div>
          <h4>Pairing was rejected</h4>
          <p>The device was not granted access.</p>
          <button
            type="button"
            className="secure-pairing__primary"
            onClick={reset}
          >
            Try again
            <ArrowRight size={15} />
          </button>
        </div>
      )}

      {phase === 'expired' && (
        <div className="secure-pairing__terminal" aria-live="polite">
          <div className="secure-pairing__terminal-icon secure-pairing__terminal-icon--error">
            <Clock3 size={24} />
          </div>
          <h4>Pairing session expired</h4>
          <p>
            This temporary session is no longer valid. Start a new session
            when your local agent is ready.
          </p>
          <button
            type="button"
            className="secure-pairing__primary"
            onClick={reset}
          >
            Start a new session
            <ArrowRight size={15} />
          </button>
        </div>
      )}

      {phase === 'cancelled' && (
        <div className="secure-pairing__terminal" aria-live="polite">
          <div className="secure-pairing__terminal-icon secure-pairing__terminal-icon--error">
            <XCircle size={24} />
          </div>
          <h4>Pairing cancelled</h4>
          <p>The temporary pairing session has been cancelled.</p>
          <button
            type="button"
            className="secure-pairing__primary"
            onClick={reset}
          >
            Start again
            <ArrowRight size={15} />
          </button>
        </div>
      )}

      {error && (
        <div className="secure-pairing__error" role="alert">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      {phase === 'error' && (
        <button
          type="button"
          className="secure-pairing__secondary"
          onClick={reset}
        >
          <RefreshCw size={14} />
          Try again
        </button>
      )}

      <div className="secure-pairing__security-note">
        <LockKeyhole size={13} />
        <span>
          Temporary approval session. Device credentials are not displayed
          or saved in browser storage by this interface.
        </span>
      </div>

    </div>
  );
}
