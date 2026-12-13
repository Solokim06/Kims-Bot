import { getSupabase } from './supabase';
import type {
  ApproveAgentPairingResponse,
  CancelAgentPairingResponse,
  GetAgentPairingSessionResponse,
  StartAgentPairingRequest,
  StartAgentPairingResponse,
} from '../types/agent-pairing';

import type {
  AgentStatus,
  ApiErrorBody,
  Project,
  ProjectSummary,
  ProjectPlanRequest,
  ProjectPlanResponse,
} from '../types';

const API_BASE = (
  import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8001'
).replace(/\/+$/, '');

const REQUEST_TIMEOUT = 30_000;

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly requestId?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

interface RequestOptions extends RequestInit {
  authenticated?: boolean;
  timeout?: number;
}

async function getAccessToken(): Promise<string | null> {
  try {
    const { data, error } = await getSupabase().auth.getSession();

    if (error) {
      throw error;
    }

    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    authenticated = true,
    timeout = REQUEST_TIMEOUT,
    headers,
    signal,
    ...init
  } = options;

  const controller = new AbortController();
  let timedOut = false;

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);

  const abortFromCaller = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', abortFromCaller, { once: true });
    }
  }

  try {
    const accessToken = authenticated
      ? await getAccessToken()
      : null;

    if (authenticated && !accessToken) {
      throw new ApiError(
        'Your session has expired. Please sign in again.',
        401,
        'AUTH_REQUIRED',
      );
    }

    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken
          ? { Authorization: `Bearer ${accessToken}` }
          : {}),
        ...headers,
      },
    });

    const requestId = response.headers.get('X-Request-ID') ?? undefined;
    const contentType = response.headers.get('content-type') ?? '';

    let payload: unknown = null;

    if (response.status !== 204) {
      if (contentType.includes('application/json')) {
        payload = await response.json();
      } else {
        payload = await response.text();
      }
    }

    if (!response.ok) {
      const body = (
        payload && typeof payload === 'object'
          ? payload
          : {}
      ) as ApiErrorBody;

      const message =
        body.detail ||
        body.message ||
        body.error ||
        (typeof payload === 'string' && payload) ||
        `The server returned HTTP ${response.status}.`;

      throw new ApiError(
        message,
        response.status,
        body.code,
        requestId,
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (error instanceof DOMException && error.name === 'AbortError') {
      if (timedOut) {
        throw new ApiError(
          'The request timed out. Please try again.',
          408,
          'REQUEST_TIMEOUT',
        );
      }

      throw new ApiError(
        'The request was cancelled.',
        499,
        'REQUEST_CANCELLED',
      );
    }

    if (error instanceof TypeError) {
      throw new ApiError(
        'Unable to reach the Kims Bot API. Check that the backend is running and reachable.',
        0,
        'NETWORK_ERROR',
      );
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

export const api = {
  health: () =>
    request<{ status: string; service: string }>(
      '/health',
      { authenticated: false, timeout: 8_000 },
    ),

  createProjectPlan: (payload: ProjectPlanRequest) =>
    request<ProjectPlanResponse>('/api/projects/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeout: 120_000,
    }),

  listProjects: () =>
    request<ProjectSummary[]>('/api/projects', { timeout: 60_000 }),

  getProject: (projectId: string) =>
    request<Project>(
      `/api/projects/${encodeURIComponent(projectId)}`,
    ),

  cancelProject: (projectId: string) =>
    request<{ cancelled: boolean; message: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/cancel`,
      { method: 'POST' },
    ),
  deleteProject: (projectId: string) =>
    request<{ deleted: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}`,
      { method: 'DELETE' },
    ),

  enqueueProject: (projectId: string) =>
    request<{ queued: boolean; message: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/enqueue`,
      { method: 'POST' },
    ),

  cleanupProject: (projectId: string) =>
    request<{ cleaned: boolean; message: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/cleanup`,
      { method: 'POST', timeout: 30_000 },
    ),

  getAgentStatus: () =>
    request<AgentStatus>('/api/agent/status'),

  startAgentPairing: (payload: StartAgentPairingRequest = {}) =>
    request<StartAgentPairingResponse>('/api/agent/pairing-sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeout: 15_000,
    }),

  getAgentPairingSession: (sessionId: string) =>
    request<GetAgentPairingSessionResponse>(
      `/api/agent/pairing-sessions/${encodeURIComponent(sessionId)}`,
      { timeout: 10_000 },
    ),

  approveAgentPairing: (sessionId: string, deviceId: string) =>
    request<ApproveAgentPairingResponse>(
      `/api/agent/pairing-sessions/${encodeURIComponent(sessionId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ deviceId }),
        timeout: 15_000,
      },
    ),

  cancelAgentPairing: (sessionId: string) =>
    request<CancelAgentPairingResponse>(
      `/api/agent/pairing-sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE', timeout: 10_000 },
    ),
};

export { API_BASE };
