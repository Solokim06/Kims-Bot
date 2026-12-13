export type AppStatus =
  | 'idle'
  | 'loading'
  | 'success'
  | 'error';

export type ProjectStatus =
  | 'draft'
  | 'planning'
  | 'queued'
  | 'generating'
  | 'coding'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'cleaned';

export type NotificationType =
  | 'system'
  | 'project'
  | 'security'
  | 'account'
  | 'success'
  | 'warning'
  | 'error';

export type NotificationPriority =
  | 'low'
  | 'normal'
  | 'high'
  | 'critical';

export type AgentTypingPace =
  | 'slow'
  | 'balanced'
  | 'fast';

export type AgentInteractionMode =
  | 'assisted'
  | 'controlled'
  | 'autonomous';

export interface ProjectFile {
  path: string;
  content: string;
  language?: string;
  size?: number;
}

export interface ProjectProgress {
  file?: string;
  line?: number | string;
  totalLines?: number;
  filesDone: number;
  totalFiles: number;
  percentage: number;
  message?: string;
  updatedAt?: string;
}

export interface Project {
  id: string;
  ownerId?: string;
  title: string;
  description: string;
  summary?: string;
  stack: string;
  status: ProjectStatus;
  files: ProjectFile[];
  createdAt: string;
  updatedAt?: string;
  completedAt?: string;
  folder?: string;
  progress?: ProjectProgress;
  error?: string;
  metadata?: Record<string, unknown>;
}

export type ProjectSummary = Omit<Project, 'files'> & {
  fileCount: number;
};

export interface ProjectPlanRequest {
  title: string;
  description: string;
  stack: string;
  requirements?: string[];
  constraints?: string[];
  maxFiles?: number;
}

export interface ProjectPlanResponse {
  project: Project;
  warnings?: string[];
  estimatedFiles?: number;
}

export interface AgentStatus {
  online: boolean;
  paired: boolean;
  extensionInstalled: boolean;
  queued: number;
  active: Array<{
    id: string;
    title: string;
    status: ProjectStatus;
    progress?: ProjectProgress;
    folder?: string;
    result?: Record<string, unknown>;
  }>;
  root?: string;
  lastCheckedAt?: string;
}

export interface AppNotification {
  id: string;
  userId?: string;
  title: string;
  message: string;
  type: NotificationType;
  priority: NotificationPriority;
  read: boolean;
  createdAt: string;
  actionUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  avatarUrl?: string;
  role?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface UserPreferences {
  theme: 'dark' | 'light' | 'system';

  compactMode: boolean;
  animationsEnabled: boolean;
  reducedMotion: boolean;

  desktopNotifications: boolean;
  emailNotifications: boolean;
  projectCompletionAlerts: boolean;
  securityAlerts: boolean;
  soundEffects: boolean;

  typingPace: AgentTypingPace;
  thinkingPauseSeconds: number;
  interactionMode: AgentInteractionMode;

  updatedAt?: string;
}

export interface UpdateUserPreferencesRequest {
  compactMode?: boolean;
  animationsEnabled?: boolean;
  reducedMotion?: boolean;

  desktopNotifications?: boolean;
  emailNotifications?: boolean;
  projectCompletionAlerts?: boolean;
  securityAlerts?: boolean;
  soundEffects?: boolean;

  typingPace?: AgentTypingPace;
  thinkingPauseSeconds?: number;
  interactionMode?: AgentInteractionMode;
}

export interface AccountUpdateRequest {
  fullName?: string;
  avatarUrl?: string;
}

export interface PasswordChangeRequest {
  currentPassword?: string;
  newPassword: string;
}

export interface ApiErrorBody {
  error?: string;
  message?: string;
  detail?: string;
  code?: string;
}

export interface ApiResponse<T> {
  data: T;
  requestId?: string;
}

export interface ActivityEvent {
  id: string;
  title: string;
  description: string;
  type: 'project' | 'agent' | 'system' | 'security';
  createdAt: string;
  metadata?: Record<string, unknown>;
}
