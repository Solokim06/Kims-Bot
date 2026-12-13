import './ActivityPage.css';

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronUp,
  Clock3,
  Code2,
  FolderKanban,
  LoaderCircle,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';

import { useAgent } from '../../hooks/useAgent';
import { useProjects } from '../../hooks/useProjects';

import type {
  ProjectSummary,
  ProjectStatus,
} from '../../types';

function formatDate(value?: string): string {
  if (!value) return 'Date unavailable';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return 'Date unavailable';
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function relativeTime(value?: string): string {
  if (!value) return 'Unknown time';

  const timestamp = new Date(value).getTime();

  if (!Number.isFinite(timestamp)) return 'Unknown time';

  const difference = Date.now() - timestamp;
  const minutes = Math.floor(difference / 60_000);

  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);

  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);

  if (days < 30) return `${days}d ago`;

  return formatDate(value);
}

function statusLabel(status: ProjectStatus): string {
  const labels: Record<ProjectStatus, string> = {
    draft: 'Draft',
    planning: 'Planning',
    queued: 'Queued',
    generating: 'Generating',
    coding: 'Coding',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
    cleaned: 'Cleaned',
  };

  return labels[status];
}

function statusClass(status: ProjectStatus): string {
  return `activity-status activity-status--${status}`;
}

function progressValue(project: ProjectSummary): number {
  const value = project.progress?.percentage;

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(100, Math.round(value)));
}

function ProjectActivityRow({
  project,
  onOpen,
}: {
  project: ProjectSummary;
  onOpen: (id: string) => void;
}) {
  const running =
    project.status === 'coding' ||
    project.status === 'generating';

  const progress = progressValue(project);

  return (
    <article className="activity-project-row">
      <div className="activity-project-row__icon">
        {project.status === 'completed' ? (
          <CheckCircle2 size={18} />
        ) : project.status === 'failed' ? (
          <AlertCircle size={18} />
        ) : running ? (
          <LoaderCircle size={18} className="activity-spin" />
        ) : (
          <Code2 size={18} />
        )}
      </div>

      <div className="activity-project-row__main">
        <div className="activity-project-row__heading">
          <strong>{project.title}</strong>
          <span className={statusClass(project.status)}>
            {statusLabel(project.status)}
          </span>
        </div>

        <p>
          {project.progress?.message ||
            project.summary ||
            project.description}
        </p>

        {running && (
          <div className="activity-project-row__progress">
            <div className="activity-progress-track">
              <span style={{ width: `${progress}%` }} />
            </div>
            <small>{progress}%</small>
          </div>
        )}

        {project.status === 'failed' && project.error && (
          <div className="activity-project-row__error">
            <AlertCircle size={13} />
            {project.error}
          </div>
        )}

        <div className="activity-project-row__meta">
          <span>
            <Clock3 size={12} />
            {relativeTime(project.updatedAt || project.createdAt)}
          </span>
          <span>
            <FolderKanban size={12} />
            {project.fileCount} files
          </span>
        </div>
      </div>

      <button
        type="button"
        className="activity-project-row__open"
        onClick={() => onOpen(project.id)}
        aria-label={`Open ${project.title}`}
        title="Open project"
      >
        <ArrowRight size={17} />
      </button>
    </article>
  );
}

export default function ActivityPage() {
  const navigate = useNavigate();

  const {
    projects,
    isLoading: projectsLoading,
    error: projectsError,
    refresh: refreshProjects,
  } = useProjects();

  const {
    status: agentStatus,
    connection,
    isLoading: agentLoading,
    isRefreshing: agentRefreshing,
    error: agentError,
    queuedCount,
    activeTasks,
    refresh: refreshAgent,
    checkConnection,
  } = useAgent({
    autoRefresh: true,
    refreshInterval: 5_000,
  });

  const [showAllProjects, setShowAllProjects] = useState(false);

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      const first = new Date(
        a.updatedAt || a.createdAt,
      ).getTime();

      const second = new Date(
        b.updatedAt || b.createdAt,
      ).getTime();

      return second - first;
    });
  }, [projects]);

  const visibleProjects = showAllProjects
    ? sortedProjects
    : sortedProjects.slice(0, 4);

  const runningProjects = projects.filter(
    (project) =>
      project.status === 'coding' ||
      project.status === 'generating',
  );

  const queuedProjects = projects.filter(
    (project) => project.status === 'queued',
  );

  const completedProjects = projects.filter(
    (project) => project.status === 'completed',
  );

  const failedProjects = projects.filter(
    (project) => project.status === 'failed',
  );

  const isRefreshing = projectsLoading || agentRefreshing;

  async function refreshAll() {
    await Promise.allSettled([
      refreshProjects(),
      refreshAgent(),
    ]);
  }

  return (
    <div className="activity-page">
      <header className="activity-header">
        <div>
          <div className="activity-eyebrow">
            <span className="activity-eyebrow__dot" />
            EXECUTION MONITOR
          </div>

          <h1>
            Live <span>activity.</span>
          </h1>

          <p>
            Monitor your coding agent, project execution and
            current workspace activity.
          </p>
        </div>

        <button
          type="button"
          className="activity-refresh"
          onClick={() => void refreshAll()}
          disabled={isRefreshing}
        >
          <RefreshCw
            size={16}
            className={isRefreshing ? 'activity-spin' : ''}
          />
          Refresh
        </button>
      </header>

      {(projectsError || agentError) && (
        <div className="activity-alert">
          <AlertCircle size={17} />
          <div>
            <strong>Some activity data is unavailable</strong>
            <p>{projectsError || agentError}</p>
          </div>
          <button
            type="button"
            onClick={() => void refreshAll()}
          >
            Retry
          </button>
        </div>
      )}

      <section className="activity-overview-grid">
        <article className="activity-stat-card">
          <div className="activity-stat-card__top">
            <span>Running projects</span>
            <div className="activity-stat-card__icon activity-stat-card__icon--violet">
              <Activity size={17} />
            </div>
          </div>
          <strong>{runningProjects.length}</strong>
          <small>Generating or coding</small>
        </article>

        <article className="activity-stat-card">
          <div className="activity-stat-card__top">
            <span>Queued projects</span>
            <div className="activity-stat-card__icon activity-stat-card__icon--cyan">
              <Clock3 size={17} />
            </div>
          </div>
          <strong>{queuedProjects.length}</strong>
          <small>Waiting for execution</small>
        </article>

        <article className="activity-stat-card">
          <div className="activity-stat-card__top">
            <span>Completed</span>
            <div className="activity-stat-card__icon activity-stat-card__icon--green">
              <CheckCircle2 size={17} />
            </div>
          </div>
          <strong>{completedProjects.length}</strong>
          <small>Completed projects</small>
        </article>

        <article className="activity-stat-card">
          <div className="activity-stat-card__top">
            <span>Failed</span>
            <div className="activity-stat-card__icon activity-stat-card__icon--red">
              <AlertCircle size={17} />
            </div>
          </div>
          <strong>{failedProjects.length}</strong>
          <small>Require attention</small>
        </article>
      </section>

      <section className="activity-agent-panel">
        <div className="activity-agent-panel__header">
          <div className="activity-agent-panel__identity">
            <div className="activity-agent-panel__icon">
              <Bot size={22} />
              <span
                className={
                  connection.connected
                    ? 'activity-agent-panel__indicator is-online'
                    : 'activity-agent-panel__indicator'
                }
              />
            </div>

            <div>
              <span className="activity-section-label">
                LOCAL EXECUTION ENVIRONMENT
              </span>
              <h2>Development agent</h2>
              <p>
                {connection.connected
                  ? 'Your local bridge is responding.'
                  : 'Your local bridge is not currently reachable.'}
              </p>
            </div>
          </div>

          <div
            className={
              connection.connected
                ? 'activity-connection activity-connection--online'
                : 'activity-connection activity-connection--offline'
            }
          >
            {connection.connected ? (
              <Wifi size={14} />
            ) : (
              <WifiOff size={14} />
            )}
            {connection.connected ? 'Connected' : 'Offline'}
          </div>
        </div>

        <div className="activity-agent-panel__details">
          <div>
            <span>Pairing</span>
            <strong>
              {connection.paired ? 'Paired' : 'Not paired'}
            </strong>
          </div>

          <div>
            <span>VS Code extension</span>
            <strong>
              {connection.extensionInstalled
                ? 'Detected'
                : 'Not detected'}
            </strong>
          </div>

          <div>
            <span>Agent queue</span>
            <strong>{queuedCount}</strong>
          </div>

          <div>
            <span>Active agent tasks</span>
            <strong>{activeTasks.length}</strong>
          </div>
        </div>

        <div className="activity-agent-panel__footer">
          <span>
            <ShieldCheck size={14} />
            Local bridge connection status
          </span>

          <button
            type="button"
            onClick={() => void checkConnection()}
            disabled={connection.checking || agentLoading}
          >
            {connection.checking || agentLoading ? (
              <LoaderCircle size={14} className="activity-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            Test connection
          </button>
        </div>

        {connection.lastCheckedAt && (
          <small className="activity-last-checked">
            Last checked: {formatDate(connection.lastCheckedAt)}
          </small>
        )}
      </section>

      <div className="activity-content-grid">
        <section className="activity-main-panel">
          <div className="activity-panel-heading">
            <div>
              <span className="activity-section-label">
                EXECUTION SNAPSHOT
              </span>
              <h2>Current project activity</h2>
              <p>
                Live project states from your workspace.
              </p>
            </div>

            <span className="activity-live-tag">
              <span />
              LIVE STATE
            </span>
          </div>

          {projectsLoading ? (
            <div className="activity-state">
              <LoaderCircle size={22} className="activity-spin" />
              <span>Loading project activity...</span>
            </div>
          ) : sortedProjects.length === 0 ? (
            <div className="activity-state activity-state--empty">
              <FolderKanban size={28} />
              <strong>No project activity yet</strong>
              <p>
                Create a project to start seeing its execution
                state here.
              </p>
              <button
                type="button"
                onClick={() => navigate('/projects')}
              >
                View projects
                <ArrowRight size={14} />
              </button>
            </div>
          ) : (
            <div className="activity-project-list">
              {visibleProjects.map((project) => (
                <ProjectActivityRow
                  key={project.id}
                  project={project}
                  onOpen={(id) => navigate(`/projects/${id}`)}
                />
              ))}
            </div>
          )}

          {sortedProjects.length > 6 && (
            <button
              type="button"
              className="activity-view-all"
              onClick={() => setShowAllProjects((current) => !current)}
              aria-expanded={showAllProjects}
            >
              {showAllProjects ? 'Show less' : `See all ${sortedProjects.length} projects`}
              {showAllProjects ? (
                <ChevronUp size={15} />
              ) : (
                <ArrowRight size={15} />
              )}
            </button>
          )}
        </section>

        <aside className="activity-side-column">
          <section className="activity-side-panel">
            <div className="activity-panel-heading">
              <div>
                <span className="activity-section-label">
                  LOCAL TASKS
                </span>
                <h2>Agent execution</h2>
              </div>
              <Terminal size={18} />
            </div>

            {activeTasks.length === 0 ? (
              <div className="activity-side-empty">
                <Server size={23} />
                <strong>No active agent tasks</strong>
                <p>
                  Active tasks reported by the local bridge
                  will appear here.
                </p>
              </div>
            ) : (
              <div className="activity-agent-tasks">
                {activeTasks.map((task) => {
                  const progress = Math.max(
                    0,
                    Math.min(
                      100,
                      Math.round(task.progress?.percentage ?? 0),
                    ),
                  );

                  return (
                    <article
                      className="activity-agent-task"
                      key={task.id}
                    >
                      <div className="activity-agent-task__heading">
                        <strong>{task.title}</strong>
                        <span>{statusLabel(task.status)}</span>
                      </div>

                      <div className="activity-progress-track">
                        <span style={{ width: `${progress}%` }} />
                      </div>

                      <div className="activity-agent-task__meta">
                        <span>{progress}%</span>
                        <span>
                          {task.progress?.filesDone ?? 0}/
                          {task.progress?.totalFiles ?? 0} files
                        </span>
                      </div>

                      {task.folder && (
                        <small>{task.folder}</small>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="activity-side-panel activity-queue-panel">
            <div className="activity-panel-heading">
              <div>
                <span className="activity-section-label">
                  WORK QUEUE
                </span>
                <h2>Execution queue</h2>
              </div>
              <Zap size={18} />
            </div>

            <div className="activity-queue-number">
              <strong>{queuedProjects.length}</strong>
              <span>workspace projects queued</span>
            </div>

            <div className="activity-queue-number">
              <strong>{queuedCount}</strong>
              <span>tasks reported by local agent</span>
            </div>

            <button
              type="button"
              onClick={() => navigate('/projects')}
            >
              Manage projects
              <ArrowDownRight size={15} />
            </button>
          </section>

          <section className="activity-side-panel activity-integrity-panel">
            <div className="activity-integrity-panel__icon">
              <Sparkles size={18} />
            </div>
            <strong>Execution visibility</strong>
            <p>
              Project states come from your project service.
              Agent status comes from your local bridge.
              Historical event tracking will require a dedicated
              activity-log service.
            </p>
          </section>
        </aside>
      </div>

      <footer className="activity-footer">
        <span>
          <Clock3 size={13} />
          Project timestamps reflect the latest data returned
          by the project service.
        </span>
        <span>
          Agent polling: every 5 seconds
        </span>
      </footer>

      {agentStatus && (
        <span className="activity-sr-only">
          Agent status received.
        </span>
      )}
    </div>
  );
}
