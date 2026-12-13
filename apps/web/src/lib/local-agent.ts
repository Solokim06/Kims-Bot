import { api } from './api';

const DEFAULT_AGENT_URL = 'http://127.0.0.1:8765';
const REQUEST_TIMEOUT = 15_000;

const AGENT_URL = (
  import.meta.env.VITE_LOCAL_AGENT_URL || DEFAULT_AGENT_URL
).replace(/\/+$/, '');

export interface AgentHealth {
  ok?: boolean;
  name?: string;
  root?: string;
  extensionInstalled?: boolean;
  extension_installed?: boolean;
  cloud_authenticated?: boolean;
  heartbeat_at?: string | null;
  heartbeat_error?: string | null;
  device_id?: string | null;
  device_revoked?: boolean;
  status?: string;
  service?: string;
  version?: string;
  [key: string]: unknown;
}

export interface AgentCleanupRequest {
  projectId?: string;
  projectName?: string;
  confirm: boolean;
}

export interface AgentCleanupResult {
  success: boolean;
  message?: string;
  deleted?: number;
  removed?: string;
  [key: string]: unknown;
}

function getErrorMessage(
  payload: unknown,
  fallback: string,
): string {
  if (typeof payload === 'string' && payload.trim()) {
    return payload;
  }

  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;

    for (const key of ['detail', 'message', 'error']) {
      const value = record[key];

      if (typeof value === 'string' && value.trim()) {
        return value;
      }
    }
  }

  return fallback;
}

/**
 * HTTP transport for the existing Windows Python bridge.
 */
async function agentRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    authenticated?: boolean;
    timeout?: number;
  } = {},
): Promise<T> {
  const {
    method = 'GET',
    body,
    authenticated = true,
    timeout = REQUEST_TIMEOUT,
  } = options;

  const controller = new AbortController();

  const timeoutId = window.setTimeout(
    () => controller.abort(),
    timeout,
  );

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (authenticated) {
    throw new Error(
      'Secure device authentication is not connected yet. Complete the new device-pairing backend integration before using authenticated agent operations.',
    );
  }

  try {
    const response = await fetch(`${AGENT_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });

    const contentType = response.headers.get('content-type') ?? '';

    let payload: unknown = null;

    if (contentType.includes('application/json')) {
      payload = await response.json();
    } else {
      payload = await response.text();
    }

    if (!response.ok) {
      throw new Error(
        getErrorMessage(
          payload,
          `The local agent returned HTTP ${response.status}.`,
        ),
      );
    }

    return payload as T;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(
        'The local agent did not respond in time. Check that Kims Bot is running.',
      );
    }

    if (
      error instanceof TypeError ||
      (error instanceof Error &&
        error.message.toLowerCase().includes('failed to fetch'))
    ) {
      throw new Error(
        `Cannot connect to the local Kims Bot agent at ${AGENT_URL}. Start kims_bot.py and check that port 8765 is available.`,
      );
    }

    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/**
 * Hand a one-time cloud pairing challenge to the local desktop agent.
 *
 * The challenge is sent directly to the loopback bridge. It is never
 * written to browser storage or included in application logs.
 */
export async function beginAgentPairing(
  challenge: string,
): Promise<{ accepted: boolean; session_id: string; status: string }> {
  if (
    typeof challenge !== 'string' ||
    challenge.length < 32 ||
    challenge.length > 256
  ) {
    throw new Error('The cloud service returned an invalid pairing challenge.');
  }

  return agentRequest<{
    accepted: boolean;
    session_id: string;
    status: string;
  }>('/pairing/claim', {
    method: 'POST',
    body: { challenge },
    authenticated: false,
    timeout: 15_000,
  });
}

/**
 * Public health endpoint. Does not require pairing.
 */
export async function checkAgentHealth(): Promise<AgentHealth> {
  return agentRequest<AgentHealth>('/health', {
    method: 'GET',
    authenticated: false,
    timeout: 5_000,
  });
}

/**
 * Request deletion of a generated project through the authenticated API.
 *
 * The backend must verify project ownership and authorize the registered
 * local agent to remove only the generated folder belonging to that project.
 */
export async function cleanupAgentProject(
  request: AgentCleanupRequest,
): Promise<AgentCleanupResult> {
  if (!request.confirm) {
    throw new Error(
      'Confirm the cleanup action before sending the request.',
    );
  }

  if (!request.projectId?.trim()) {
    throw new Error(
      'A project ID is required for agent cleanup.',
    );
  }

  const result = await api.cleanupProject(request.projectId);

  if (result.cleaned !== true) {
    throw new Error(
      result.message || 'The backend did not confirm project cleanup.',
    );
  }

  return {
    success: true,
    message: result.message || 'The generated project folder was removed.',
    deleted: 1,
  };
}

/**
 * Test bridge reachability independently of pairing.
 */
export async function testLocalAgentConnection(): Promise<{
  connected: boolean;
  health?: AgentHealth;
  error?: string;
}> {
  try {
    const health = await checkAgentHealth();

    return {
      connected: health.ok === true,
      health,
    };
  } catch (error) {
    return {
      connected: false,
      error:
        error instanceof Error
          ? error.message
          : 'Unable to reach the local agent.',
    };
  }
}
