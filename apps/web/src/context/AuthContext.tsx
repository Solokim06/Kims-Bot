import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import type {
  Session,
  User,
} from '@supabase/supabase-js';

import { getSupabase, isSupabaseConfigured } from '../lib/supabase';
import { signOut as signOutService } from '../lib/auth';

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isEmailVerified: boolean;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

interface AuthProviderProps {
  children: ReactNode;
}

const AuthContext = createContext<AuthContextValue | undefined>(
  undefined,
);

export function AuthProvider({
  children,
}: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let mounted = true;

    if (!isSupabaseConfigured) {
      setIsLoading(false);

      return () => {
        mounted = false;
      };
    }

    const supabase = getSupabase();

    /*
     * Subscribe before requesting the initial session.
     * This avoids missing authentication events during initialization.
     */
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;

      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setIsLoading(false);
    });

    /*
     * Restore the persisted session when the application starts.
     */
    async function restoreSession() {
      try {
        const { data, error } = await supabase.auth.getSession();

        if (error) {
          throw error;
        }

        if (!mounted) return;

        setSession(data.session);
        setUser(data.session?.user ?? null);
      } catch (error) {
        console.error(
          '[Kims Bot] Unable to restore authentication session:',
          error,
        );

        if (!mounted) return;

        setSession(null);
        setUser(null);
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    }

    void restoreSession();

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  /**
   * Refresh the current authentication session.
   */
  const refreshSession = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setSession(null);
      setUser(null);
      return;
    }

    const supabase = getSupabase();

    const { data, error } = await supabase.auth.getSession();

    if (error) {
      throw error;
    }

    setSession(data.session);
    setUser(data.session?.user ?? null);
  }, []);

  /**
   * Sign out and clear the current application session.
   */
  const signOut = useCallback(async () => {
    try {
      await signOutService();
    } catch (error) {
      /*
       * Do not silently pretend that a failed remote sign-out
       * succeeded. The caller receives the original error.
       */
      throw error;
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      isAuthenticated: Boolean(user && session),
      isLoading,
      isEmailVerified: Boolean(user?.email_confirmed_at),
      signOut,
      refreshSession,
    }),
    [
      user,
      session,
      isLoading,
      signOut,
      refreshSession,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

/**
 * Access authentication state from any component inside AuthProvider.
 */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error(
      'useAuth must be used inside an AuthProvider.',
    );
  }

  return context;
}

/**
 * Convenient authentication state helpers.
 */
export function useIsAuthenticated(): boolean {
  return useAuth().isAuthenticated;
}

export function useCurrentUser(): User | null {
  return useAuth().user;
}
