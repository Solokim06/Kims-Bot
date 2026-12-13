import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bell,
  Bot,
  CheckCheck,
  CheckCircle2,
  Clock3,
  FolderKanban,
  Info,
  LoaderCircle,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';

import { useNotifications } from '../../hooks/useNotifications';
import type { AppNotification } from '../../lib/notifications';

import './settings.css';

type NotificationFilter = 'all' | 'unread' | 'read';

function formatDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Date unavailable';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatRelativeDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Unknown time';
  }

  const elapsed = Math.max(0, Date.now() - date.getTime());
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (elapsed < minute) return 'Just now';
  if (elapsed < hour) return `${Math.floor(elapsed / minute)}m ago`;
  if (elapsed < day) return `${Math.floor(elapsed / hour)}h ago`;
  if (elapsed < 7 * day) return `${Math.floor(elapsed / day)}d ago`;

  return formatDate(value);
}

function getNotificationIcon(type: AppNotification['type']) {
  const props = { size: 18, strokeWidth: 1.8 };

  switch (type) {
    case 'success':
      return <CheckCircle2 {...props} />;
    case 'warning':
      return <AlertTriangle {...props} />;
    case 'error':
      return <AlertCircle {...props} />;
    case 'project':
      return <FolderKanban {...props} />;
    case 'agent':
      return <Bot {...props} />;
    case 'security':
      return <Shield {...props} />;
    case 'info':
    case 'system':
    default:
      return <Info {...props} />;
  }
}

function isInternalUrl(value: string | null): value is string {
  return Boolean(value && value.startsWith('/') && !value.startsWith('//'));
}

function isNotificationTableUnavailable(message: string): boolean {
  const normalized = message.toLowerCase();

  return (
    normalized.includes('notifications') &&
    (
      normalized.includes('does not exist') ||
      normalized.includes('schema cache') ||
      normalized.includes('relation') ||
      normalized.includes('not found')
    )
  );
}

export default function NotificationsSettingsPage() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<NotificationFilter>('all');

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
    autoRefresh: true,
    refreshInterval: 30_000,
    limit: 100,
  });

  const filteredNotifications = useMemo(() => {
    if (filter === 'unread') {
      return notifications.filter((item) => !item.is_read);
    }

    if (filter === 'read') {
      return notifications.filter((item) => item.is_read);
    }

    return notifications;
  }, [filter, notifications]);

  const readCount = notifications.length - unreadCount;
  const tableUnavailable = error
    ? isNotificationTableUnavailable(error)
    : false;

  async function handleNotificationClick(
    notification: AppNotification,
  ) {
    try {
      if (!notification.is_read) {
        await markAsRead(notification.id);
      }

      if (isInternalUrl(notification.action_url)) {
        navigate(notification.action_url);
      }
    } catch {
      // The notification hook exposes the operation error.
    }
  }

  async function handleMarkAllRead() {
    try {
      await markAllAsRead();
    } catch {
      // The notification hook exposes the operation error.
    }
  }

  async function handleRemove(id: string) {
    try {
      await remove(id);
    } catch {
      // The notification hook exposes the operation error.
    }
  }

  async function handleClearRead() {
    try {
      await clearRead();
    } catch {
      // The notification hook exposes the operation error.
    }
  }

  return (
    <div className="settings-page notifications-page">
      <header className="settings-page__header">
        <div>
          <span className="settings-eyebrow">
            ACCOUNT ACTIVITY
          </span>

          <h1>Notifications</h1>

          <p>
            Keep track of project updates, local agent activity and
            important account events.
          </p>
        </div>

        <div className="notifications-page__header-icon">
          <Bell size={21} />
          {unreadCount > 0 && (
            <span className="notifications-page__header-count">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </div>
      </header>

      <div className="notifications-summary">
        <article className="notifications-summary__card">
          <span className="notifications-summary__icon">
            <Activity size={17} />
          </span>
          <div>
            <span>Total loaded</span>
            <strong>{notifications.length}</strong>
          </div>
        </article>

        <article className="notifications-summary__card">
          <span className="notifications-summary__icon notifications-summary__icon--violet">
            <Bell size={17} />
          </span>
          <div>
            <span>Unread</span>
            <strong>{unreadCount}</strong>
          </div>
        </article>

        <article className="notifications-summary__card">
          <span className="notifications-summary__icon notifications-summary__icon--cyan">
            <CheckCheck size={17} />
          </span>
          <div>
            <span>Read</span>
            <strong>{readCount}</strong>
          </div>
        </article>
      </div>

      <section className="settings-card notifications-card">
        <div className="notifications-toolbar">
          <div className="notifications-toolbar__heading">
            <div>
              <h2>Activity feed</h2>
              <p>Your latest account notifications.</p>
            </div>
          </div>

          <div className="notifications-toolbar__actions">
            <button
              type="button"
              className="notifications-action-button"
              onClick={() => void refresh()}
              disabled={isRefreshing}
            >
              <RefreshCw
                size={14}
                className={isRefreshing ? 'notifications-spin' : ''}
              />
              Refresh
            </button>

            <button
              type="button"
              className="notifications-action-button"
              onClick={() => void handleMarkAllRead()}
              disabled={unreadCount === 0 || isMutating}
            >
              <CheckCheck size={14} />
              Mark all read
            </button>

            <button
              type="button"
              className="notifications-action-button notifications-action-button--danger"
              onClick={() => void handleClearRead()}
              disabled={readCount === 0 || isMutating}
            >
              <Trash2 size={14} />
              Clear read
            </button>
          </div>
        </div>

        <div className="notifications-filter">
          {([
            ['all', 'All', notifications.length],
            ['unread', 'Unread', unreadCount],
            ['read', 'Read', readCount],
          ] as const).map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              className={
                filter === value
                  ? 'notifications-filter__button is-active'
                  : 'notifications-filter__button'
              }
              onClick={() => setFilter(value)}
              aria-pressed={filter === value}
            >
              {label}
              <span>{count}</span>
            </button>
          ))}
        </div>

        {error && (
          <div className="notifications-error" role="alert">
            <AlertCircle size={17} />
            <div>
              <strong>
                {tableUnavailable
                  ? 'Notification storage is not configured'
                  : 'Unable to load notifications'}
              </strong>
              <p>
                {tableUnavailable
                  ? 'The Supabase notifications table has not been created or is not available in the current database schema. Apply the notification database migration when backend setup begins.'
                  : error}
              </p>
            </div>
          </div>
        )}

        {isLoading && notifications.length === 0 && !error ? (
          <div className="notifications-state">
            <LoaderCircle
              size={25}
              className="notifications-spin"
            />
            <strong>Loading your notifications</strong>
            <p>Checking your account activity.</p>
          </div>
        ) : filteredNotifications.length === 0 ? (
          <div className="notifications-state">
            <span className="notifications-state__icon">
              {error ? <Bell size={24} /> : <CheckCheck size={24} />}
            </span>

            <strong>
              {error
                ? 'Notifications are unavailable'
                : filter === 'unread'
                  ? 'You are all caught up'
                  : filter === 'read'
                    ? 'No read notifications'
                    : 'No notifications yet'}
            </strong>

            <p>
              {error
                ? 'Notification delivery will become available after the required database configuration is complete.'
                : filter === 'unread'
                  ? 'There are no unread notifications in your account.'
                  : filter === 'read'
                    ? 'Notifications you have read will appear here.'
                    : 'Project and account updates will appear here when notification events are generated.'}
            </p>

            {error && (
              <button
                type="button"
                className="notifications-action-button"
                onClick={() => void refresh()}
                disabled={isRefreshing}
              >
                <RefreshCw size={14} />
                Try again
              </button>
            )}
          </div>
        ) : (
          <div className="notifications-feed">
            {filteredNotifications.map((notification) => (
              <article
                key={notification.id}
                className={`notifications-feed__item${notification.is_read ? ' is-read' : ' is-unread'}`}
              >
                <button
                  type="button"
                  className={`notifications-feed__icon notifications-feed__icon--${notification.type}`}
                  onClick={() => void handleNotificationClick(notification)}
                  aria-label={`Open ${notification.title}`}
                  disabled={isMutating}
                >
                  {getNotificationIcon(notification.type)}
                </button>

                <button
                  type="button"
                  className="notifications-feed__content"
                  onClick={() => void handleNotificationClick(notification)}
                  disabled={isMutating}
                >
                  <span className="notifications-feed__title">
                    {notification.title}
                    {!notification.is_read && (
                      <span className="notifications-feed__unread-dot" />
                    )}
                  </span>

                  <span className="notifications-feed__message">
                    {notification.message}
                  </span>

                  <span
                    className="notifications-feed__time"
                    title={formatDate(notification.created_at)}
                  >
                    <Clock3 size={12} />
                    {formatRelativeDate(notification.created_at)}
                  </span>
                </button>

                <div className="notifications-feed__controls">
                  {!notification.is_read && (
                    <button
                      type="button"
                      onClick={() =>
                        void markAsRead(notification.id).catch(() => undefined)
                      }
                      disabled={isMutating}
                      aria-label={`Mark ${notification.title} as read`}
                      title="Mark as read"
                    >
                      <CheckCheck size={15} />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRemove(notification.id)}
                    disabled={isMutating}
                    aria-label={`Delete ${notification.title}`}
                    title="Delete notification"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="notifications-footer-note">
        <Shield size={16} />
        <p>
          Notifications are private to your account. Their availability
          depends on the configured Supabase database and notification
          event service.
        </p>
      </section>
    </div>
  );
}
