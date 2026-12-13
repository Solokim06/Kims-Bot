import { getCurrentUser, getSupabase } from './supabase';

export type NotificationType =
  | 'info'
  | 'success'
  | 'warning'
  | 'error'
  | 'project'
  | 'agent'
  | 'security'
  | 'system';

export interface AppNotification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: NotificationType;
  is_read: boolean;
  read_at: string | null;
  action_url: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface NotificationListResult {
  notifications: AppNotification[];
  unreadCount: number;
}

function getClient() {
  const client = getSupabase();

  if (!client) {
    throw new Error(
      'Notifications require Supabase configuration. Check your environment variables.',
    );
  }

  return client;
}

async function getUserId(): Promise<string> {
  const user = await getCurrentUser();

  if (!user) {
    throw new Error('You must be signed in to access notifications.');
  }

  return user.id;
}

function throwIfError(error: { message: string } | null): void {
  if (error) {
    throw new Error(error.message);
  }
}

export async function getNotifications(
  limit = 50,
): Promise<NotificationListResult> {
  const client = getClient();
  const userId = await getUserId();

  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));

  const { data, error } = await client
    .from('notifications')
    .select(
      'id, user_id, title, message, type, is_read, read_at, action_url, metadata, created_at',
    )
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  throwIfError(error);

  const notifications = (data ?? []) as AppNotification[];

  return {
    notifications,
    unreadCount: notifications.filter(
      (notification) => !notification.is_read,
    ).length,
  };
}

export async function markNotificationAsRead(
  notificationId: string,
): Promise<void> {
  if (!notificationId.trim()) {
    throw new Error('A notification ID is required.');
  }

  const client = getClient();
  const userId = await getUserId();

  const { error } = await client
    .from('notifications')
    .update({
      is_read: true,
      read_at: new Date().toISOString(),
    })
    .eq('id', notificationId)
    .eq('user_id', userId);

  throwIfError(error);
}

export async function markAllNotificationsAsRead(): Promise<void> {
  const client = getClient();
  const userId = await getUserId();

  const { error } = await client
    .from('notifications')
    .update({
      is_read: true,
      read_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('is_read', false);

  throwIfError(error);
}

export async function deleteNotification(
  notificationId: string,
): Promise<void> {
  if (!notificationId.trim()) {
    throw new Error('A notification ID is required.');
  }

  const client = getClient();
  const userId = await getUserId();

  const { error } = await client
    .from('notifications')
    .delete()
    .eq('id', notificationId)
    .eq('user_id', userId);

  throwIfError(error);
}

export async function deleteAllReadNotifications(): Promise<void> {
  const client = getClient();
  const userId = await getUserId();

  const { error } = await client
    .from('notifications')
    .delete()
    .eq('user_id', userId)
    .eq('is_read', true);

  throwIfError(error);
}
