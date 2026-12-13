import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  AlertCircle,
  AlertTriangle,
  Bell,
  Bot,
  CheckCheck,
  CheckCircle2,
  FolderKanban,
  Info,
  Shield,
  Trash2,
  X,
} from 'lucide-react';

import { useNotifications } from '../../hooks/useNotifications';

import type { AppNotification } from '../../lib/notifications';
import './NotificationCenter.css';

function formatNotificationDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Unknown date';
  }

  const elapsed = Date.now() - date.getTime();
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (elapsed < minute) return 'Just now';
  if (elapsed < hour) {
    return `${Math.floor(elapsed / minute)}m ago`;
  }
  if (elapsed < day) {
    return `${Math.floor(elapsed / hour)}h ago`;
  }
  if (elapsed < 7 * day) {
    return `${Math.floor(elapsed / day)}d ago`;
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year:
      date.getFullYear() !== new Date().getFullYear()
        ? 'numeric'
        : undefined,
  }).format(date);
}

function NotificationIcon({ type }: { type: AppNotification['type'] }) {
  const common = { size: 17, strokeWidth: 1.8 };

  switch (type) {
    case 'success':
      return <CheckCircle2 {...common} />;
    case 'warning':
      return <AlertTriangle {...common} />;
    case 'error':
      return <AlertCircle {...common} />;
    case 'project':
      return <FolderKanban {...common} />;
    case 'agent':
      return <Bot {...common} />;
    case 'security':
      return <Shield {...common} />;
    case 'info':
    case 'system':
    default:
      return <Info {...common} />;
  }
}

function getInternalActionUrl(value: string | null): string | null {
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\\\')
  ) {
    return null;
  }

  try {
    const destination = new URL(value, window.location.origin);

    if (destination.origin !== window.location.origin) {
      return null;
    }

    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return null;
  }
}

export function NotificationCenter() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;

    const panel = panelRef.current;

    if (!panel) return;

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        !panel.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener('pointerdown', handleOutsidePointerDown);

    const getFocusableElements = () =>
      Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

    getFocusableElements()[0]?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        return;
      }

      if (event.key !== 'Tab') return;

      const focusable = getFocusableElements();

      if (focusable.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || !panel?.contains(active))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (active === last || !panel?.contains(active))) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handleOutsidePointerDown);
      triggerRef.current?.focus();
    };
  }, [open]);

  const {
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
  } = useNotifications({
    autoRefresh: open,
    refreshInterval: 30_000,
    limit: 50,
  });

  async function handleNotificationClick(
    notification: AppNotification,
  ) {
    try {
      if (!notification.is_read) {
        await markAsRead(notification.id);
      }

      const destination = getInternalActionUrl(
        notification.action_url,
      );

      if (destination) {
        setOpen(false);
        navigate(destination);
      }
    } catch {
      // The hook exposes the failure in its error state.
    }
  }

  async function handleMarkAllRead() {
    try {
      await markAllAsRead();
    } catch {
      // The hook exposes the failure in its error state.
    }
  }

  async function handleClearRead() {
    try {
      await clearRead();
    } catch {
      // The hook exposes the failure in its error state.
    }
  }

  async function handleRemove(id: string) {
    try {
      await remove(id);
    } catch {
      // The hook exposes the failure in its error state.
    }
  }

  return (
    <div className="notification-center">
      <button
        type="button"
        ref={triggerRef}
        className="notification-trigger"
        aria-controls="kims-notification-panel"
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : 'Notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        <Bell size={19} strokeWidth={1.8} />

        {unreadCount > 0 && (
          <span
            className="notification-trigger__badge"
            aria-live="polite"
            aria-atomic="true"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            className="notification-backdrop"
            aria-label="Close notifications"
            onClick={() => setOpen(false)}
          />

          <section
            ref={panelRef}
            id="kims-notification-panel"
            className="notification-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Notification center"
            tabIndex={-1}
          >
            <header className="notification-panel__header">
              <div>
                <span className="notification-panel__eyebrow">
                  ACTIVITY CENTER
                </span>

                <h2>Notifications</h2>

                <p>
                  {unreadCount === 0
                    ? 'You are all caught up.'
                    : `${unreadCount} unread notification${
                        unreadCount === 1 ? '' : 's'
                      }`}
                </p>
              </div>

              <button
                type="button"
                className="notification-icon-button"
                aria-label="Close notification center"
                onClick={() => setOpen(false)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="notification-panel__toolbar">
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={isRefreshing}
              >
                {isRefreshing ? 'Refreshing…' : 'Refresh'}
              </button>

              <div className="notification-panel__actions">
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  disabled={unreadCount === 0 || isMutating}
                  title="Mark all notifications as read"
                >
                  <CheckCheck size={14} />
                  Mark all read
                </button>

                <button
                  type="button"
                  onClick={() => void handleClearRead()}
                  disabled={
                    isMutating ||
                    !notifications.some((item) => item.is_read)
                  }
                  title="Delete read notifications"
                >
                  <Trash2 size={14} />
                  Clear read
                </button>
              </div>
            </div>

            {error && (
              <div
                className="notification-panel__error"
                role="alert"
              >
                <AlertCircle size={15} />
                <span>{error}</span>
              </div>
            )}

            <div className="notification-panel__list">
              {isLoading && notifications.length === 0 ? (
                <div className="notification-empty">
                  <span className="notification-empty__icon">
                    <Bell size={22} />
                  </span>
                  <strong>Loading notifications</strong>
                  <p>Checking your activity…</p>
                </div>
              ) : notifications.length === 0 ? (
                <div className="notification-empty">
                  <span className="notification-empty__icon">
                    <CheckCheck size={22} />
                  </span>
                  <strong>No notifications yet</strong>
                  <p>
                    Updates about your projects and local agent will
                    appear here.
                  </p>
                </div>
              ) : (
                notifications.map((notification) => (
                  <article
                    key={notification.id}
                    className={[
                      'notification-item',
                      notification.is_read
                        ? 'notification-item--read'
                        : 'notification-item--unread',
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      className="notification-item__content"
                      onClick={() =>
                        void handleNotificationClick(notification)
                      }
                      disabled={isMutating}
                    >
                      <span
                        className={`notification-item__icon notification-item__icon--${notification.type}`}
                      >
                        <NotificationIcon
                          type={notification.type}
                        />
                      </span>

                      <span className="notification-item__body">
                        <span className="notification-item__title">
                          {notification.title}
                          {!notification.is_read && (
                            <span className="notification-item__dot" />
                          )}
                        </span>

                        <span className="notification-item__message">
                          {notification.message}
                        </span>

                        <span className="notification-item__time">
                          {formatNotificationDate(
                            notification.created_at,
                          )}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      className="notification-item__remove"
                      aria-label={`Delete ${notification.title}`}
                      title="Delete notification"
                      disabled={isMutating}
                      onClick={() =>
                        void handleRemove(notification.id)
                      }
                    >
                      <X size={15} />
                    </button>
                  </article>
                ))
              )}
            </div>

            <footer className="notification-panel__footer">
              <span>
                Showing {notifications.length} notification
                {notifications.length === 1 ? '' : 's'}
              </span>

              <span>
                {isRefreshing ? 'Syncing…' : 'Live refresh enabled'}
              </span>
            </footer>
          </section>
        </>
      )}
    </div>
  );
}

export default NotificationCenter;
