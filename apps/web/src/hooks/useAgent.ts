import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { api } from '../lib/api';

import {
  testLocalAgentConnection,
} from '../lib/local-agent';

import type {
  AgentHealth,
} from '../lib/local-agent';

import type {
  AgentStatus,
} from '../types';

const DEFAULT_REFRESH_INTERVAL = 5_000;
const MIN_REFRESH_INTERVAL = 2_000;
const MAX_REFRESH_INTERVAL = 60_000;

export interface UseAgentOptions {
  autoRefresh?: boolean;
  refreshInterval?: number;
}

export interface AgentConnectionState {
  connected: boolean;
  paired: boolean;
  extensionInstalled: boolean;
  checking: boolean;
  lastCheckedAt: string | null;
  error: string | null;
  health: AgentHealth | null;
}

export interface UseAgentResult {
  status: AgentStatus | null;
  connection: AgentConnectionState;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  queuedCount: number;
  activeCount: number;
  activeTasks: AgentStatus['active'];
  refresh: () => Promise<void>;
  checkConnection: () => Promise<void>;
  startPolling: () => void;
  stopPolling: () => void;
}

function normalizeRefreshInterval(interval: number): number {
  return Math.min(
    MAX_REFRESH_INTERVAL,
    Math.max(MIN_REFRESH_INTERVAL, interval),
  );
}

function getMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected local agent error occurred.';
}

function getHeartbeatError(health: AgentHealth | null): string | null {
  if (health?.cloud_authenticated === true) {
    return null;
  }

  if (
    typeof health?.heartbeat_error === 'string' &&
    health.heartbeat_error.trim()
  ) {
    return health.heartbeat_error;
  }

  if (health?.device_revoked === true) {
    return 'The registered device was rejected by the cloud. Re-pairing is required.';
  }

  return 'The local agent has not established an authenticated cloud connection.';
}

function getConnectionError(
  localConnected: boolean,
  health: AgentHealth | null,
  backendStatus: AgentStatus | null,
  backendError: string | null,
  localError: string | null,
): string | null {
  const errors: string[] = [];

  if (!localConnected) {
    errors.push(localError ?? 'The local agent is unavailable.');
  } else if (health?.cloud_authenticated !== true) {
    errors.push(getHeartbeatError(health) ?? 'Cloud authentication is unavailable.');
  }

  if (backendError) {
    errors.push(backendError);
  } else if (backendStatus && backendStatus.online !== true) {
    errors.push('The cloud has not received a recent authenticated device heartbeat.');
  }

  return errors.length > 0 ? errors.join(' ') : null;
}

const INITIAL_CONNECTION: AgentConnectionState = {
  connected: false,
  paired: false,
  extensionInstalled: false,
  checking: false,
  lastCheckedAt: null,
  error: null,
  health: null,
};

export function useAgent(
  options: UseAgentOptions = {},
): UseAgentResult {
  const {
    autoRefresh = true,
    refreshInterval = DEFAULT_REFRESH_INTERVAL,
  } = options;

  const interval = normalizeRefreshInterval(refreshInterval);

  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [connection, setConnection] =
    useState<AgentConnectionState>(INITIAL_CONNECTION);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const pollingRef = useRef(false);
  const inFlightRef = useRef(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );

  const checkConnection = useCallback(async () => {
    setConnection((current) => ({
      ...current,
      checking: true,
      error: null,
    }));

    try {
      const [healthResult, statusResult] = await Promise.allSettled([
        testLocalAgentConnection(),
        api.getAgentStatus(),
      ]);

      if (!mountedRef.current) return;

      const localResult =
        healthResult.status === 'fulfilled'
          ? healthResult.value
          : null;

      const backendStatus =
        statusResult.status === 'fulfilled'
          ? statusResult.value
          : null;

      if (backendStatus) {
        setStatus(backendStatus);
      }

      const localConnected = localResult?.connected === true;
      const health = localResult?.health ?? null;

      const localError =
        healthResult.status === 'rejected'
          ? getMessage(healthResult.reason)
          : localResult?.error ?? null;

      const backendError =
        statusResult.status === 'rejected'
          ? getMessage(statusResult.reason)
          : null;

      const combinedError = getConnectionError(
        localConnected,
        health,
        backendStatus,
        backendError,
        localError,
      );

      const connected =
        localConnected &&
        health?.cloud_authenticated === true &&
        backendStatus?.online === true;

      setConnection((current) => ({
        ...current,
        connected,
        paired: backendStatus
          ? backendStatus.paired === true
          : current.paired,
        extensionInstalled: Boolean(
          backendStatus?.extensionInstalled ??
          health?.extensionInstalled ??
          health?.extension_installed ??
          current.extensionInstalled,
        ),
        checking: false,
        lastCheckedAt: new Date().toISOString(),
        health,
        error: combinedError,
      }));

      setError(combinedError);
    } catch (err) {
      if (!mountedRef.current) return;

      const message = getMessage(err);

      setConnection((current) => ({
        ...current,
        connected: false,
        checking: false,
        lastCheckedAt: new Date().toISOString(),
        error: message,
      }));

      setError(message);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return;

    inFlightRef.current = true;
    setIsRefreshing(true);
    setError(null);

    try {
      const [statusResult, healthResult] = await Promise.allSettled([
        api.getAgentStatus(),
        testLocalAgentConnection(),
      ]);

      if (!mountedRef.current) return;

      const backendStatus =
        statusResult.status === 'fulfilled'
          ? statusResult.value
          : null;

      const localResult =
        healthResult.status === 'fulfilled'
          ? healthResult.value
          : null;

      const health = localResult?.health ?? null;
      const localConnected = localResult?.connected === true;

      if (backendStatus) {
        setStatus(backendStatus);
      }

      const backendError =
        statusResult.status === 'rejected'
          ? getMessage(statusResult.reason)
          : null;

      const localError =
        healthResult.status === 'rejected'
          ? getMessage(healthResult.reason)
          : localResult?.error ?? null;

      const combinedError = getConnectionError(
        localConnected,
        health,
        backendStatus,
        backendError,
        localError,
      );

      const connected =
        localConnected &&
        health?.cloud_authenticated === true &&
        backendStatus?.online === true;

      setConnection((current) => ({
        ...current,
        connected,
        paired: backendStatus
          ? backendStatus.paired === true
          : current.paired,
        extensionInstalled: Boolean(
          backendStatus?.extensionInstalled ??
          health?.extensionInstalled ??
          health?.extension_installed ??
          current.extensionInstalled,
        ),
        checking: false,
        lastCheckedAt: new Date().toISOString(),
        health,
        error: combinedError,
      }));

      setError(combinedError);
    } finally {
      inFlightRef.current = false;

      if (mountedRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  const stopPolling = useCallback(() => {
    pollingRef.current = false;

    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const startPolling = useCallback(() => {
    if (pollingRef.current) return;

    pollingRef.current = true;

    void refresh();

    intervalRef.current = setInterval(() => {
      if (pollingRef.current) {
        void refresh();
      }
    }, interval);
  }, [interval, refresh]);

  useEffect(() => {
    mountedRef.current = true;

    if (autoRefresh) {
      startPolling();
    } else {
      void refresh();
    }

    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [
    autoRefresh,
    startPolling,
    stopPolling,
    refresh,
  ]);

  const activeTasks = status?.active ?? [];

  return {
    status,
    connection,
    isLoading,
    isRefreshing,
    error,
    queuedCount: status?.queued ?? 0,
    activeCount: activeTasks.length,
    activeTasks,
    refresh,
    checkConnection,
    startPolling,
    stopPolling,
  };
}
