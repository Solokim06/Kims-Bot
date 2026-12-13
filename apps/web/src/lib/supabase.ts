import {
  createClient,
  type SupabaseClient,
  type User,
  type Session,
} from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

const REMEMBER_SESSION_KEY = 'kimsbot.auth.remember';

export const isSupabaseConfigured = Boolean(
  supabaseUrl && supabaseAnonKey,
);

let client: SupabaseClient | null = null;

function shouldRememberSession(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }

  return window.localStorage.getItem(REMEMBER_SESSION_KEY) === 'true';
}

/**
 * Select whether Supabase sessions survive a browser restart.
 *
 * Remember me enabled:
 *   Supabase session is stored in localStorage.
 *
 * Remember me disabled:
 *   Supabase session is stored in sessionStorage.
 *
 * The adapter reads this preference dynamically so the sign-in
 * screen can select the storage mode before authentication begins.
 */
const authStorage = {
  async getItem(key: string): Promise<string | null> {
    if (typeof window === 'undefined') {
      return null;
    }

    // PKCE verifiers must survive a confirmation link opening
    // in another tab of the same browser.
    if (key.includes('code-verifier')) {
      return (
        window.localStorage.getItem(key) ??
        window.sessionStorage.getItem(key)
      );
    }

    if (shouldRememberSession()) {
      return (
        window.localStorage.getItem(key) ??
        window.sessionStorage.getItem(key)
      );
    }

    return window.sessionStorage.getItem(key);
  },

  async setItem(key: string, value: string): Promise<void> {
    if (typeof window === 'undefined') {
      return;
    }

    // Keep only the short-lived PKCE verifier cross-tab accessible.
    // The authenticated session still respects the Remember me choice.
    if (key.includes('code-verifier')) {
      window.localStorage.setItem(key, value);
      window.sessionStorage.removeItem(key);
      return;
    }

    if (shouldRememberSession()) {
      window.localStorage.setItem(key, value);
      window.sessionStorage.removeItem(key);
      return;
    }

    window.sessionStorage.setItem(key, value);
    window.localStorage.removeItem(key);
  },

  async removeItem(key: string): Promise<void> {
    if (typeof window === 'undefined') {
      return;
    }

    window.localStorage.removeItem(key);
    window.sessionStorage.removeItem(key);
  },
};

/**
 * Called immediately before password or OAuth sign-in.
 * The preference is intentionally separate from the Supabase token.
 */
export function setRememberSession(remember: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }

  window.localStorage.setItem(
    REMEMBER_SESSION_KEY,
    remember ? 'true' : 'false',
  );
}

/**
 * Returns the configured Supabase client.
 *
 * The application can still load its public shell without credentials
 * during local development, but authenticated operations must fail
 * explicitly instead of silently pretending to work.
 */
export function getSupabase(): SupabaseClient {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
    );
  }

  if (!client) {
    client = createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        storage: authStorage,
      },
      global: {
        headers: {
          'X-Client-Info': 'kimsbot-web',
        },
      },
    });
  }

  return client;
}

export type AuthenticatedUser = User;
export type AuthenticatedSession = Session;

export async function getCurrentSession(): Promise<Session | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    throw new Error(`Unable to retrieve session: ${error.message}`);
  }

  return data.session;
}

export async function getCurrentUser(): Promise<User | null> {
  const supabase = getSupabase();
  const { data, error } = await supabase.auth.getUser();

  if (error) {
    if (error.name === 'AuthSessionMissingError') {
      return null;
    }

    throw new Error(`Unable to retrieve account: ${error.message}`);
  }

  return data.user;
}

export async function signOutEverywhere(): Promise<void> {
  const supabase = getSupabase();
  const { error } = await supabase.auth.signOut({
    scope: 'global',
  });

  if (error) {
    throw new Error(`Sign out failed: ${error.message}`);
  }
}

/**
 * Use this helper for database tables that contain user-owned data.
 * The caller must still apply ownership policies in Supabase RLS.
 */
export async function requireAuthenticatedUser(): Promise<User> {
  const user = await getCurrentUser();

  if (!user) {
    throw new Error('You must sign in to perform this action.');
  }

  return user;
}
