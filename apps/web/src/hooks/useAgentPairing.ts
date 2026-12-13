import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { api } from '../lib/api';
import { beginAgentPairing } from '../lib/local-agent';

import type {
  AgentPairingSession,
  AgentPairingStatus,
} from '../types/agent-pairing';

export type AgentPairingPhase =
  | 'idle'
  | 'creating'
  | 'awaiting_agent'
  | 'review'
  | 'approving'
  | 'cancelling'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  | 'error';

interface UseAgentPairingResult {
  session: AgentPairingSession | null;
  phase: AgentPairingPhase;
  error: string | null;
  isPolling: boolean;
  start: () => Promise<void>;
  approve: () => Promise<void>;
  cancel: () => Promise<void>;
  refresh: () => Promise<void>;
  reset: () => void;
}

const POLL_INTERVAL = 3_000;
const INITIAL_POLL_DELAY = 1_500;
const MAX_POLL_FAILURES = 5;

const TERMINAL_STATUSES: AgentPairingStatus[] = [
  'approved',
  'rejected',
  'expired',
  'cancelled',
];

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return 'The device pairing request could not be completed. Please try again.';
}

function getPhase(status: AgentPairingStatus): AgentPairingPhase {
  return status;
}

function isTerminalStatus(status: AgentPairingStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

function isSessionExpired(session: AgentPairingSession): boolean {
  const expiry = Date.parse(session.expiresAt);

  return Number.isFinite(expiry) && expiry <= Date.now();
}

function normalizeSession(
  nextSession: AgentPairingSession,
): AgentPairingSession {
  if (
    !isTerminalStatus(nextSession.status) &&
    isSessionExpired(nextSession)
  ) {
    return {
      ...nextSession,
      status: 'expired',
      message: 'This temporary pairing session has expired.',
    };
  }

  return nextSession;
}

export function useAgentPairing(): UseAgentPairingResult {
  const [session, setSession] =
    useState<AgentPairingSession | null>(null);

  const [phase, setPhase] =
    useState<AgentPairingPhase>('idle');

  const [error, setError] = useState<string | null>(null);

  const [isPolling, setIsPolling] = useState(false);

  const mountedRef = useRef(false);
  const actionInFlightRef = useRef(false);
  const pollFailuresRef = useRef(0);

  const applySession = useCallback(
    (incomingSession: AgentPairingSession) => {
      const nextSession = normalizeSession(incomingSession);

      setSession(nextSession);
      setPhase(getPhase(nextSession.status));
      setError(null);

      return nextSession;
    },
    [],
  );

  const refresh = useCallback(async () => {
    if (
      !session ||
      actionInFlightRef.current ||
      (isTerminalStatus(session.status) && session.status !== 'approved')
    ) {
      return;
    }

    actionInFlightRef.current = true;
    setIsPolling(true);

    try {
      const response = await api.getAgentPairingSession(session.id);

      if (!mountedRef.current) return;

      pollFailuresRef.current = 0;
      applySession(response.session);
    } catch (requestError) {
      if (mountedRef.current) {
        setError(getErrorMessage(requestError));
      }
    } finally {
      actionInFlightRef.current = false;

      if (mountedRef.current) {
        setIsPolling(false);
      }
    }
  }, [session, applySession]);

  const start = useCallback(async () => {
    if (actionInFlightRef.current) return;

    actionInFlightRef.current = true;
    pollFailuresRef.current = 0;

    setSession(null);
    setError(null);
    setIsPolling(false);
    setPhase('creating');

    try {
      const response = await api.startAgentPairing();

      if (!mountedRef.current) {
        // The component may have unmounted while the cloud request was
        // completing. Best-effort cancellation prevents an orphaned session.
        void api.cancelAgentPairing(response.session.id).catch(() => undefined);
        return;
      }

      try {
        const handoff = await beginAgentPairing(response.challenge);

        if (!handoff.accepted) {
          throw new Error(
            'The local agent did not accept the pairing request.',
          );
        }

        if (handoff.session_id !== response.session.id) {
          throw new Error(
            'The local agent acknowledged a different pairing session.',
          );
        }

        if (!mountedRef.current) {
          void api.cancelAgentPairing(response.session.id).catch(() => undefined);
          return;
        }

        applySession(response.session);
      } catch (handoffError) {
        // Best effort: close the cloud session if the local bridge is
        // unavailable or rejects the one-time challenge.
        await api.cancelAgentPairing(response.session.id).catch(() => ({
          cancelled: false,
        }));

        throw handoffError;
      }
    } catch (requestError) {
      if (!mountedRef.current) return;

      setPhase('error');
      setError(getErrorMessage(requestError));
    } finally {
      actionInFlightRef.current = false;
    }
  }, [applySession]);

  const approve = useCallback(async () => {
    if (
      !session?.device?.id ||
      phase !== 'review' ||
      actionInFlightRef.current
    ) {
      return;
    }

    if (isSessionExpired(session)) {
      setSession({
        ...session,
        status: 'expired',
        message: 'This temporary pairing session has expired.',
      });
      setPhase('expired');
      setError(null);
      return;
    }

    actionInFlightRef.current = true;

    setPhase('approving');
    setError(null);

    try {
      const response = await api.approveAgentPairing(
        session.id,
        session.device.id,
      );

      if (!mountedRef.current) return;

      const nextSession = applySession(response.session);

      if (
        !response.approved &&
        nextSession.status === 'review'
      ) {
        setError(
          'The device has not been approved yet. Please try again.',
        );
      }
    } catch (requestError) {
      if (!mountedRef.current) return;

      if (isSessionExpired(session)) {
        setSession({
          ...session,
          status: 'expired',
        });
        setPhase('expired');
      } else {
        setPhase('review');
      }

      setError(getErrorMessage(requestError));
    } finally {
      actionInFlightRef.current = false;
    }
  }, [session, phase, applySession]);

  const cancel = useCallback(async () => {
    if (actionInFlightRef.current) return;

    if (!session) {
      setPhase('cancelled');
      return;
    }

    if (isTerminalStatus(session.status)) return;

    const previousPhase = phase;

    actionInFlightRef.current = true;
    setError(null);
    setPhase('cancelling');

    try {
      const response = await api.cancelAgentPairing(session.id);

      if (!mountedRef.current) return;

      if (response.cancelled) {
        setSession((current) =>
          current
            ? { ...current, status: 'cancelled' }
            : null,
        );

        setPhase('cancelled');
      } else {
        setPhase(
          isSessionExpired(session) ? 'expired' : previousPhase,
        );

        setError(
          'The pairing session could not be cancelled. Refresh its status before trying again.',
        );
      }
    } catch (requestError) {
      if (mountedRef.current) {
        if (isSessionExpired(session)) {
          setSession({
            ...session,
            status: 'expired',
          });
          setPhase('expired');
        } else {
          setPhase(previousPhase);
        }

        setError(getErrorMessage(requestError));
      }
    } finally {
      actionInFlightRef.current = false;
    }
  }, [session, phase]);

  const reset = useCallback(() => {
    if (actionInFlightRef.current) return;

    pollFailuresRef.current = 0;

    setSession(null);
    setPhase('idle');
    setError(null);
    setIsPolling(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (
      !session?.id ||
      (phase !== 'awaiting_agent' && phase !== 'review')
    ) {
      return undefined;
    }

    let active = true;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      if (!active || actionInFlightRef.current) {
        if (active) {
          timeoutId = setTimeout(poll, POLL_INTERVAL);
        }

        return;
      }

      try {
        const response = await api.getAgentPairingSession(session.id);

        if (!active || !mountedRef.current) return;

        pollFailuresRef.current = 0;

        const nextSession = normalizeSession(response.session);

        setSession(nextSession);
        setPhase(getPhase(nextSession.status));
        setError(null);
      } catch (requestError) {
        if (!active || !mountedRef.current) return;

        pollFailuresRef.current += 1;

        if (pollFailuresRef.current >= MAX_POLL_FAILURES) {
          setPhase('error');
          setError(
            `${getErrorMessage(requestError)} Automatic status checks have stopped. Start a new pairing session when the service is available.`,
          );

          return;
        }

        setError(
          `${getErrorMessage(requestError)} Retrying status check (${pollFailuresRef.current}/${MAX_POLL_FAILURES}).`,
        );
      }

      if (active) {
        timeoutId = setTimeout(poll, POLL_INTERVAL);
      }
    };

    timeoutId = setTimeout(poll, INITIAL_POLL_DELAY);

    return () => {
      active = false;

      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    };
  }, [session?.id, session?.status, phase]);

  return {
    session,
    phase,
    error,
    isPolling,
    start,
    approve,
    cancel,
    refresh,
    reset,
  };
}
