import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  deleteAllReadNotifications,
  deleteNotification,
  getNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../lib/notifications';

import type {
  AppNotification,
  NotificationListResult,
} from '../lib/notifications';

export interface UseNotificationsOptions {
  autoRefresh?: boolean;
  refreshInterval?: number;
  limit?: number;
}

export interface UseNotificationsResult {
  notifications: AppNotification[];
  unreadCount: number;
  isLoading: boolean;
  isRefreshing: boolean;
  isMutating: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  remove: (id: string) => Promise<void>;
  clearRead: () => Promise<void>;
  clearError: () => void;
}

const DEFAULT_REFRESH_INTERVAL = 30_000;

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected notification error occurred.';
}

export function useNotifications(
  options: UseNotificationsOptions = {},
): UseNotificationsResult {
  const {
    autoRefresh = true,
    refreshInterval = DEFAULT_REFRESH_INTERVAL,
    limit = 50,
  } = options;

  const [notifications, setNotifications] = useState<
    AppNotification[]
  >([]);

  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const loadingRef = useRef(false);
  const mutationRef = useRef(false);

  const refresh = useCallback(async () => {
    if (loadingRef.current) return;

    loadingRef.current = true;
    setIsRefreshing(true);

    try {
      const result: NotificationListResult =
        await getNotifications(limit);

      if (!mountedRef.current) return;

      setNotifications(result.notifications);
      setUnreadCount(result.unreadCount);
      setError(null);
    } catch (err) {
      if (mountedRef.current) {
        setError(getErrorMessage(err));
      }
    } finally {
      loadingRef.current = false;

      if (mountedRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [limit]);

  const runMutation = useCallback(
    async (operation: () => Promise<void>) => {
      if (mutationRef.current) return;

      mutationRef.current = true;
      setIsMutating(true);
      setError(null);

      try {
        await operation();
        await refresh();
      } catch (err) {
        if (mountedRef.current) {
          setError(getErrorMessage(err));
        }

        throw err;
      } finally {
        mutationRef.current = false;

        if (mountedRef.current) {
          setIsMutating(false);
        }
      }
    },
    [refresh],
  );

  const markAsRead = useCallback(
    async (id: string) => {
      await runMutation(async () => {
        await markNotificationAsRead(id);
      });
    },
    [runMutation],
  );

  const markAllAsRead = useCallback(async () => {
    await runMutation(async () => {
      await markAllNotificationsAsRead();
    });
  }, [runMutation]);

  const remove = useCallback(
    async (id: string) => {
      await runMutation(async () => {
        await deleteNotification(id);
      });
    },
    [runMutation],
  );

  const clearRead = useCallback(async () => {
    await runMutation(async () => {
      await deleteAllReadNotifications();
    });
  }, [runMutation]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    void refresh();

    let timer: ReturnType<typeof setInterval> | undefined;

    if (autoRefresh) {
      timer = setInterval(() => {
        void refresh();
      }, Math.max(5_000, refreshInterval));
    }

    return () => {
      mountedRef.current = false;

      if (timer) {
        clearInterval(timer);
      }
    };
  }, [autoRefresh, refreshInterval, refresh]);

  return {
    notifications,
    unreadCount,
    isLoading,
    isRefreshing,
    isMutating,
    error,
    refresh,
    markAsRead,
    markAllAsRead,
    remove,
    clearRead,
    clearError,
  };
}
