import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Code2,
  FolderKanban,
  Layers3,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Terminal,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';

import { useProjects } from '../../hooks/useProjects';
import { useAgent } from '../../hooks/useAgent';
import type { ProjectSummary, ProjectStatus } from '../../types';

import './overview.css';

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
  }).format(date);
}

function formatRelativeDate(value?: string): string {
  if (!value) return 'Recently';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return 'Recently';

  const difference = Date.now() - date.getTime();
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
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
  return `overview-status overview-status--${status}`;
}

function getProjectProgress(project: ProjectSummary): number {
  const percentage = project.progress?.percentage;

  if (typeof percentage !== 'number' || !Number.isFinite(percentage)) {
    return project.status === 'completed' ? 100 : 0;
  }

  return Math.max(0, Math.min(100, percentage));
}

function ProjectRow({ project }: { project: ProjectSummary }) {
  const progress = getProjectProgress(project);

  return (
    <article className="overview-project-row">
      <div className="overview-project-row__icon">
        <Code2 size={17} />
      </div>

      <div className="overview-project-row__main">
        <div className="overview-project-row__title-line">
          <h3>{project.title}</h3>
          <span className={statusClass(project.status)}>
            {statusLabel(project.status)}
          </span>
        </div>

        <p>
          {project.summary || project.description}
        </p>

        <div className="overview-project-row__meta">
          <span>
            <Layers3 size={12} />
            {project.stack}
          </span>
          <span>
            <Clock3 size={12} />
            {formatRelativeDate(project.updatedAt || project.createdAt)}
          </span>
          <span>
            {project.fileCount} {project.fileCount === 1 ? 'file' : 'files'}
          </span>
        </div>

        {['generating', 'coding'].includes(project.status) && (
          <div className="overview-project-row__progress">
            <div>
              <span>Execution progress</span>
              <strong>{progress}%</strong>
            </div>
            <div className="overview-progress-track">
              <span style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}
      </div>

      <ArrowRight
        className="overview-project-row__arrow"
        size={17}
      />
    </article>
  );
}

export default function OverviewPage() {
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
    activeCount,
    activeTasks,
    refresh: refreshAgent,
  } = useAgent();

  const totals = useMemo(() => {
    const count = (status: ProjectStatus) =>
      projects.filter((project) => project.status === status).length;

    return {
      all: projects.length,
      active:
        count('planning') +
        count('queued') +
        count('generating') +
        count('coding'),
      completed: count('completed'),
      failed: count('failed'),
      drafts: count('draft'),
    };
  }, [projects]);

  const recentProjects = useMemo(
    () =>
      [...projects]
        .sort(
          (a, b) =>
            new Date(b.updatedAt || b.createdAt).getTime() -
            new Date(a.updatedAt || a.createdAt).getTime(),
        )
        .slice(0, 5),
    [projects],
  );

  const agentConnected = connection.connected;
  const agentPaired = connection.paired;
  const isRefreshing = agentRefreshing;

  async function refreshWorkspace() {
    await Promise.allSettled([
      refreshProjects(),
      refreshAgent(),
    ]);
  }

  return (
    <div className="overview-page">
      <section className="overview-welcome">
        <div className="overview-welcome__copy">
          <span className="overview-eyebrow">
            <Sparkles size={13} />
            YOUR DEVELOPMENT COMMAND CENTER
          </span>

          <h1>
            Build something
            <span> extraordinary.</span>
          </h1>

          <p>
            Plan software with AI, manage your projects and execute
            coding tasks through your local development environment.
          </p>

          <div className="overview-welcome__actions">
            <Link
              to="/projects"
              className="overview-primary-action"
            >
              <Plus size={16} />
              Explore projects
            </Link>

            <button
              type="button"
              className="overview-secondary-action"
              onClick={() => void refreshWorkspace()}
              disabled={projectsLoading || isRefreshing}
            >
              <RefreshCw
                size={15}
                className={
                  projectsLoading || isRefreshing
                    ? 'overview-spin'
                    : ''
                }
              />
              Refresh workspace
            </button>
          </div>
        </div>

        <div className="overview-welcome__visual" aria-hidden="true">
          <div className="overview-visual-orbit overview-visual-orbit--outer" />
          <div className="overview-visual-orbit overview-visual-orbit--inner" />
          <div className="overview-visual-core">
            <BotMark />
          </div>
          <span className="overview-visual-node overview-visual-node--one">
            <Code2 size={16} />
          </span>
          <span className="overview-visual-node overview-visual-node--two">
            <Terminal size={16} />
          </span>
          <span className="overview-visual-node overview-visual-node--three">
            <Zap size={16} />
          </span>
        </div>

        <div className="overview-welcome__coordinates">
          <span>KB / WORKSPACE</span>
          <span>DEVELOPMENT ENVIRONMENT</span>
        </div>
      </section>

      <section className="overview-section">
        <div className="overview-section__heading">
          <div>
            <span className="overview-eyebrow">
              WORKSPACE INTELLIGENCE
            </span>
            <h2>Project overview</h2>
          </div>

          <span className="overview-section__updated">
            <span className="overview-live-dot" />
            Live application data
          </span>
        </div>

        {projectsError && (
          <div className="overview-error" role="alert">
            <CircleAlert size={17} />
            <span>{projectsError}</span>
            <button
              type="button"
              onClick={() => void refreshProjects()}
            >
              Retry
            </button>
          </div>
        )}

        <div className="overview-metrics">
          <MetricCard
            label="Total projects"
            value={projectsLoading ? '—' : String(totals.all)}
            detail="Projects in your account"
            icon={<FolderKanban size={18} />}
            tone="violet"
          />

          <MetricCard
            label="In progress"
            value={projectsLoading ? '—' : String(totals.active)}
            detail="Planning and execution"
            icon={<Activity size={18} />}
            tone="cyan"
          />

          <MetricCard
            label="Completed"
            value={projectsLoading ? '—' : String(totals.completed)}
            detail="Successfully completed"
            icon={<CheckCircle2 size={18} />}
            tone="green"
          />

          <MetricCard
            label="Needs attention"
            value={projectsLoading ? '—' : String(totals.failed)}
            detail="Projects with failures"
            icon={<CircleAlert size={18} />}
            tone="amber"
          />
        </div>
      </section>

      <div className="overview-main-grid">
        <section className="overview-panel overview-projects-panel">
          <div className="overview-panel__heading">
            <div>
              <span className="overview-eyebrow">
                PROJECT DIRECTORY
              </span>
              <h2>Recent projects</h2>
              <p>Your latest saved development work.</p>
            </div>

            <Link
              to="/projects"
              className="overview-text-link"
            >
              View all
              <ArrowRight size={14} />
            </Link>
          </div>

          {projectsLoading ? (
            <div className="overview-state">
              <RefreshCw size={20} className="overview-spin" />
              <span>Loading your projects…</span>
            </div>
          ) : recentProjects.length > 0 ? (
            <div className="overview-project-list">
              {recentProjects.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                />
              ))}
            </div>
          ) : (
            <div className="overview-empty">
              <span className="overview-empty__icon">
                <FolderKanban size={23} />
              </span>
              <h3>Your workspace is ready</h3>
              <p>
                Projects you create will appear here. Start by
                planning your first coding project.
              </p>
              <Link to="/projects">
                Go to projects
                <ArrowRight size={14} />
              </Link>
            </div>
          )}
        </section>

        <div className="overview-side-column">
          <section className="overview-panel overview-agent-panel">
            <div className="overview-panel__heading">
              <div>
                <span className="overview-eyebrow">
                  LOCAL EXECUTION
                </span>
                <h2>Agent connection</h2>
              </div>

              <span
                className={[
                  'overview-agent-indicator',
                  agentConnected
                    ? 'overview-agent-indicator--online'
                    : 'overview-agent-indicator--offline',
                ].join(' ')}
              >
                {agentConnected ? 'ONLINE' : 'OFFLINE'}
              </span>
            </div>

            <div className="overview-agent-identity">
              <span className="overview-agent-identity__icon">
                <Server size={21} />
              </span>
              <div>
                <strong>Windows local agent</strong>
                <span>
                  {agentLoading
                    ? 'Checking connection…'
                    : agentConnected
                      ? 'Bridge responding'
                      : 'No active connection'}
                </span>
              </div>
            </div>

            <div className="overview-agent-details">
              <div>
                <span>Pairing</span>
                <strong>{agentPaired ? 'Paired' : 'Not paired'}</strong>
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
                <span>Last checked</span>
                <strong>
                  {connection.lastCheckedAt
                    ? formatRelativeDate(connection.lastCheckedAt)
                    : 'Not checked'}
                </strong>
              </div>
            </div>

            {agentError && (
              <p className="overview-agent-error">
                {agentError}
              </p>
            )}

            <div className="overview-agent-footer">
              <span>
                {agentConnected ? (
                  <Wifi size={14} />
                ) : (
                  <WifiOff size={14} />
                )}
                {agentConnected
                  ? 'Local bridge reachable'
                  : 'Waiting for local bridge'}
              </span>

              <button
                type="button"
                onClick={() => void refreshAgent()}
                disabled={agentLoading || isRefreshing}
                aria-label="Refresh agent status"
                title="Refresh agent status"
              >
                <RefreshCw
                  size={15}
                  className={
                    agentLoading || isRefreshing
                      ? 'overview-spin'
                      : ''
                  }
                />
              </button>
            </div>
          </section>

          <section className="overview-panel overview-queue-panel">
            <div className="overview-panel__heading">
              <div>
                <span className="overview-eyebrow">
                  EXECUTION PIPELINE
                </span>
                <h2>Agent workload</h2>
              </div>
              <Terminal size={17} />
            </div>

            <div className="overview-queue-stats">
              <div>
                <strong>{agentLoading ? '—' : queuedCount}</strong>
                <span>Queued</span>
              </div>
              <div>
                <strong>{agentLoading ? '—' : activeCount}</strong>
                <span>Active</span>
              </div>
            </div>

            {activeTasks.length > 0 ? (
              <div className="overview-task-list">
                {activeTasks.slice(0, 3).map((task) => (
                  <div
                    className="overview-task"
                    key={task.id}
                  >
                    <span className="overview-task__pulse" />
                    <div>
                      <strong>{task.title}</strong>
                      <span>{statusLabel(task.status)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overview-queue-empty">
                {agentStatus?.online
                  ? 'No active execution tasks.'
                  : 'Connect your local agent to start executing tasks.'}
              </div>
            )}

            <Link
              to="/activity"
              className="overview-text-link overview-queue-link"
            >
              Open activity monitor
              <ArrowRight size={14} />
            </Link>
          </section>
        </div>
      </div>

      <section className="overview-bottom-strip">
        <div className="overview-bottom-strip__icon">
          <Sparkles size={18} />
        </div>
        <div>
          <strong>Your development environment</strong>
          <p>
            {totals.all === 0
              ? 'Your project directory is empty. Create a project to begin.'
              : `${totals.all} saved ${totals.all === 1 ? 'project' : 'projects'} · ${totals.drafts} drafts · ${totals.failed} requiring attention.`}
          </p>
        </div>
        <Link to="/projects">
          Manage projects
          <ArrowRight size={14} />
        </Link>
      </section>
    </div>
  );
}

function MetricCard({
  label,
  value,
  detail,
  icon,
  tone,
}: {
  label: string;
  value: string;
  detail: string;
  icon: React.ReactNode;
  tone: 'violet' | 'cyan' | 'green' | 'amber';
}) {
  return (
    <article className={`overview-metric overview-metric--${tone}`}>
      <div className="overview-metric__top">
        <span>{label}</span>
        <span className="overview-metric__icon">{icon}</span>
      </div>
      <strong className="overview-metric__value">{value}</strong>
      <span className="overview-metric__detail">{detail}</span>
    </article>
  );
}

function BotMark() {
  return (
    <div className="overview-bot-mark">
      <Code2 size={34} strokeWidth={1.5} />
    </div>
  );
}
