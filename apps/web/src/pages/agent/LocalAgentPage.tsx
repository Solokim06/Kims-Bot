import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  CircleDot,
  Clock3,
  Code2,
  Cpu,
  ExternalLink,
  Folder,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  Plug,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';

import AgentPairingPanel from '../../components/agent/AgentPairingPanel';
import { useAgent } from '../../hooks/useAgent';
import {
  cleanupAgentProject,
} from '../../lib/local-agent';
import type { ProjectStatus } from '../../types';

import './LocalAgentPage.css';

function formatDate(value?: string): string {
  if (!value) return 'Not available';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return 'Not available';

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function getProgress(
  progress?: {
    percentage?: number;
    filesDone?: number;
    totalFiles?: number;
  },
): number {
  if (!progress) return 0;

  if (typeof progress.percentage === 'number') {
    return Math.max(0, Math.min(100, progress.percentage));
  }

  if (
    typeof progress.filesDone === 'number' &&
    typeof progress.totalFiles === 'number' &&
    progress.totalFiles > 0
  ) {
    return Math.max(
      0,
      Math.min(100, (progress.filesDone / progress.totalFiles) * 100),
    );
  }

  return 0;
}

function getStatusLabel(status: ProjectStatus): string {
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

  return labels[status] ?? status;
}

function getStatusClass(status: ProjectStatus): string {
  if (status === 'completed') return 'is-completed';
  if (status === 'failed') return 'is-failed';
  if (status === 'queued') return 'is-queued';
  if (status === 'coding' || status === 'generating') return 'is-running';
  if (status === 'cancelled' || status === 'cleaned') return 'is-muted';

  return 'is-pending';
}

export default function LocalAgentPage() {
  const {
    status,
    connection,
    isLoading,
    isRefreshing,
    error,
    queuedCount,
    activeCount,
    activeTasks,
    refresh,
  } = useAgent({
    autoRefresh: true,
    refreshInterval: 5_000,
  });

  const [cleanupTask, setCleanupTask] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [isCleaning, setIsCleaning] = useState(false);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const [cleanupSuccess, setCleanupSuccess] = useState<string | null>(null);

  const [cleanedTaskIds, setCleanedTaskIds] = useState<string[]>(() => {
    try {
      const stored = window.localStorage.getItem('kimsbot.cleaned-agent-tasks');
      const parsed: unknown = stored ? JSON.parse(stored) : [];

      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string')
        : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'kimsbot.cleaned-agent-tasks',
        JSON.stringify(cleanedTaskIds),
      );
    } catch {
      // Cleanup remains successful even when browser storage is unavailable.
    }
  }, [cleanedTaskIds]);

  const visibleTasks = useMemo(
    () => activeTasks.filter((task) => !cleanedTaskIds.includes(task.id)),
    [activeTasks, cleanedTaskIds],
  );

  const completedCount = useMemo(
    () => visibleTasks.filter((task) => task.status === 'completed').length,
    [visibleTasks],
  );

  const failedCount = useMemo(
    () => visibleTasks.filter((task) => task.status === 'failed').length,
    [visibleTasks],
  );

  const handleRefresh = async () => {
    // Refresh backend device status and local bridge health together.
    await refresh();
  };

  const handleCleanup = async () => {
    if (!cleanupTask || isCleaning) return;

    setIsCleaning(true);
    setCleanupError(null);
    setCleanupSuccess(null);

    try {
      const result = await cleanupAgentProject({
        projectId: cleanupTask.id,
        projectName: cleanupTask.title,
        confirm: true,
      });

      setCleanedTaskIds((current) =>
        current.includes(cleanupTask.id)
          ? current
          : [...current, cleanupTask.id],
      );
      setCleanupSuccess(
        result.message || `Generated files for "${cleanupTask.title}" were removed.`,
      );
      setCleanupTask(null);
      await refresh();
    } catch (err) {
      setCleanupError(
        err instanceof Error
          ? err.message
          : 'The generated project could not be cleaned up.',
      );
    } finally {
      setIsCleaning(false);
    }
  };

  const showStatusError =
    Boolean(error) && (!connection.connected || connection.paired);

  return (
    <div className="agent-page">
      <header className="agent-page__header">
        <div>
          <div className="agent-page__eyebrow">
            <span className="agent-page__eyebrow-dot" />
            LOCAL EXECUTION ENVIRONMENT
          </div>

          <h1>Local Agent</h1>

          <p>
            Connect your browser to the Kims Bot agent running on your
            computer. Monitor its connection, VS Code integration and
            project execution queue.
          </p>
        </div>

        <button
          type="button"
          className="agent-button agent-button--secondary"
          onClick={() => void handleRefresh()}
          disabled={isRefreshing || connection.checking}
        >
          {isRefreshing || connection.checking ? (
            <LoaderCircle size={16} className="agent-spin" />
          ) : (
            <RefreshCw size={16} />
          )}
          Refresh status
        </button>
      </header>

      <section className="agent-connection-card">
        <div className="agent-connection-card__main">
          <div className="agent-connection-card__icon">
            <Bot size={27} />
            <span
              className={`agent-connection-card__indicator ${
                connection.connected ? 'is-online' : 'is-offline'
              }`}
            />
          </div>

          <div className="agent-connection-card__copy">
            <span className="agent-section-label">BRIDGE CONNECTION</span>

            <h2>
              {connection.checking
                ? 'Checking local agent…'
                : connection.connected
                  ? 'Local agent detected'
                  : 'Local agent unavailable'}
            </h2>

            <p>
              {connection.connected
                ? 'The local HTTP bridge is responding on this computer.'
                : 'Start the Kims Bot Python agent on your computer, then test the connection again.'}
            </p>
          </div>
        </div>

        <div className="agent-connection-card__badges">
          <span
            className={`agent-badge ${
              connection.connected ? 'is-success' : 'is-danger'
            }`}
          >
            <span />
            {connection.connected ? 'Bridge online' : 'Bridge offline'}
          </span>

          <span
            className={`agent-badge ${
              connection.paired ? 'is-success' : 'is-warning'
            }`}
          >
            <span />
            {connection.paired ? 'Browser paired' : 'Pairing required'}
          </span>
        </div>

        <div className="agent-connection-card__footer">
          <span>
            <Clock3 size={13} />
            Last checked: {formatDate(connection.lastCheckedAt ?? undefined)}
          </span>

          <span>
            <LockKeyhole size={13} />
            Authenticated browser session
          </span>
        </div>
      </section>

      {showStatusError && (
        <div className="agent-alert agent-alert--error" role="alert">
          <AlertCircle size={18} />
          <div>
            <strong>Connection diagnostic</strong>
            <p>{error}</p>
          </div>
        </div>
      )}

      <div className="agent-metrics">
        <article className="agent-metric">
          <div className="agent-metric__icon is-violet">
            <Activity size={18} />
          </div>
          <div>
            <span>Active tasks</span>
            <strong>{connection.paired ? activeCount : '—'}</strong>
            <small>Reported by the local bridge</small>
          </div>
        </article>

        <article className="agent-metric">
          <div className="agent-metric__icon is-cyan">
            <Clock3 size={18} />
          </div>
          <div>
            <span>Queued tasks</span>
            <strong>{connection.paired ? queuedCount : '—'}</strong>
            <small>Waiting for the VS Code agent</small>
          </div>
        </article>

        <article className="agent-metric">
          <div className="agent-metric__icon is-green">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <span>Completed</span>
            <strong>{connection.paired ? completedCount : '—'}</strong>
            <small>Visible in the current agent status</small>
          </div>
        </article>

        <article className="agent-metric">
          <div className="agent-metric__icon is-red">
            <XCircle size={18} />
          </div>
          <div>
            <span>Failed</span>
            <strong>{connection.paired ? failedCount : '—'}</strong>
            <small>Tasks reporting an execution error</small>
          </div>
        </article>
      </div>

      <div className="agent-content-grid">
        <section className="agent-panel agent-pairing">
          <div className="agent-panel__heading">
            <div className="agent-panel__heading-icon">
              <PlugZap size={19} />
            </div>
            <div>
              <span className="agent-section-label">SECURE ACCESS</span>
              <h2>Browser pairing</h2>
            </div>
          </div>

          <AgentPairingPanel />

        </section>

        <section className="agent-panel agent-environment">
          <div className="agent-panel__heading">
            <div className="agent-panel__heading-icon">
              <Monitor size={19} />
            </div>
            <div>
              <span className="agent-section-label">COMPUTER STATUS</span>
              <h2>Execution environment</h2>
            </div>
          </div>

          <div className="agent-environment__item">
            <div className="agent-environment__icon">
              <Plug size={17} />
            </div>
            <div>
              <strong>Local HTTP bridge</strong>
              <span>127.0.0.1:8765</span>
            </div>
            <span
              className={`agent-environment__state ${
                connection.connected ? 'is-good' : 'is-bad'
              }`}
            >
              {connection.connected ? 'Online' : 'Offline'}
            </span>
          </div>

          <div className="agent-environment__item">
            <div className="agent-environment__icon">
              <Code2 size={17} />
            </div>
            <div>
              <strong>VS Code extension</strong>
              <span>
                {connection.connected
                  ? connection.extensionInstalled
                    ? 'Extension detected by the bridge'
                    : 'Extension not detected'
                  : 'Waiting for bridge'}
              </span>
            </div>
            <span
              className={`agent-environment__state ${
                connection.extensionInstalled ? 'is-good' : 'is-muted'
              }`}
            >
              {connection.extensionInstalled ? 'Installed' : 'Unknown'}
            </span>
          </div>

          <div className="agent-environment__item">
            <div className="agent-environment__icon">
              <Folder size={17} />
            </div>
            <div>
              <strong>Generated projects directory</strong>
              <span className="agent-environment__path">
                {connection.connected
                  ? connection.health?.root ?? status?.root ?? 'Not reported'
                  : 'Unavailable'}
              </span>
            </div>
          </div>

          <div className="agent-environment__item">
            <div className="agent-environment__icon">
              <Cpu size={17} />
            </div>
            <div>
              <strong>Task execution</strong>
              <span>Managed by the local VS Code extension</span>
            </div>
            <span
              className={`agent-environment__state ${
                connection.paired ? 'is-good' : 'is-muted'
              }`}
            >
              {connection.paired ? 'Accessible' : 'Locked'}
            </span>
          </div>
        </section>
      </div>

      <section className="agent-panel agent-tasks">
        <div className="agent-tasks__header">
          <div className="agent-panel__heading">
            <div className="agent-panel__heading-icon">
              <Terminal size={19} />
            </div>
            <div>
              <span className="agent-section-label">LIVE EXECUTION</span>
              <h2>Agent task queue</h2>
            </div>
          </div>

          <div className="agent-tasks__live">
            <span className={connection.paired ? 'is-live' : ''} />
            {connection.paired ? 'Live status' : 'Pair to view tasks'}
          </div>
        </div>

        {cleanupSuccess && (
          <div className="agent-cleanup-feedback is-success" role="status">
            <CheckCircle2 size={16} />
            <span>{cleanupSuccess}</span>
            <button
              type="button"
              aria-label="Dismiss cleanup message"
              onClick={() => setCleanupSuccess(null)}
            >
              <XCircle size={15} />
            </button>
          </div>
        )}

        {cleanupError && !cleanupTask && (
          <div className="agent-cleanup-feedback is-error" role="alert">
            <AlertCircle size={16} />
            <span>{cleanupError}</span>
            <button
              type="button"
              aria-label="Dismiss cleanup error"
              onClick={() => setCleanupError(null)}
            >
              <XCircle size={15} />
            </button>
          </div>
        )}

        {!connection.paired ? (
          <div className="agent-empty">
            <div className="agent-empty__icon">
              <LockKeyhole size={22} />
            </div>
            <h3>Task queue is protected</h3>
            <p>
              Pair this browser with your local agent to inspect queued and
              active tasks.
            </p>
          </div>
        ) : isLoading && !status ? (
          <div className="agent-empty">
            <LoaderCircle size={25} className="agent-spin" />
            <p>Loading agent tasks…</p>
          </div>
        ) : visibleTasks.length === 0 ? (
          <div className="agent-empty">
            <div className="agent-empty__icon">
              <Zap size={22} />
            </div>
            <h3>No reported tasks</h3>
            <p>
              When tasks are sent to the local agent, their execution
              status will appear here.
            </p>
          </div>
        ) : (
          <div className="agent-task-list">
            {visibleTasks.map((task) => {
              const progress = getProgress(task.progress);
              const isRunning =
                task.status === 'coding' ||
                task.status === 'generating';

              return (
                <article className="agent-task" key={task.id}>
                  <div className="agent-task__top">
                    <div className="agent-task__identity">
                      <div className="agent-task__icon">
                        <Code2 size={17} />
                      </div>
                      <div>
                        <h3>{task.title || 'Untitled task'}</h3>
                        <span className="agent-task__id">
                          {task.id}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`agent-task__status ${getStatusClass(
                        task.status,
                      )}`}
                    >
                      {isRunning && <CircleDot size={12} />}
                      {getStatusLabel(task.status)}
                    </span>
                  </div>

                  <div className="agent-task__progress">
                    <div className="agent-task__progress-label">
                      <span>
                        {task.progress?.message ||
                          task.progress?.file ||
                          (isRunning
                            ? 'Execution in progress'
                            : 'Execution status')}
                      </span>
                      <strong>{Math.round(progress)}%</strong>
                    </div>

                    <div
                      className="agent-task__progress-track"
                      role="progressbar"
                      aria-label={`Progress for ${task.title}`}
                      aria-valuenow={Math.round(progress)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <span
                        style={{ width: `${progress}%` }}
                        className={getStatusClass(task.status)}
                      />
                    </div>
                  </div>

                  <div className="agent-task__footer">
                    <span>
                      <Clock3 size={12} />
                      {task.progress?.updatedAt
                        ? formatDate(task.progress.updatedAt)
                        : 'Status reported by local agent'}
                    </span>

                    {task.folder && (
                      <span className="agent-task__folder" title={task.folder}>
                        <Folder size={12} />
                        Output folder available
                      </span>
                    )}

                    {(task.status === 'completed' || task.status === 'failed') && (
                      <button
                        type="button"
                        className="agent-task__cleanup"
                        onClick={() => {
                          setCleanupError(null);
                          setCleanupTask({
                            id: task.id,
                            title: task.title || 'Untitled task',
                          });
                        }}
                        disabled={isCleaning}
                      >
                        <Trash2 size={12} />
                        Clean generated files
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="agent-tasks__footer">
          <span>
            <Activity size={14} />
            Status refreshes automatically every five seconds.
          </span>

          <button
            type="button"
            className="agent-text-button"
            onClick={() => void refresh()}
            disabled={!connection.paired || isRefreshing}
          >
            <RefreshCw
              size={14}
              className={isRefreshing ? 'agent-spin' : ''}
            />
            Refresh queue
          </button>
        </div>
      </section>

      <section className="agent-panel agent-setup">
        <div className="agent-panel__heading">
          <div className="agent-panel__heading-icon">
            <Terminal size={19} />
          </div>
          <div>
            <span className="agent-section-label">GETTING STARTED</span>
            <h2>Start your local environment</h2>
          </div>
        </div>

        <div className="agent-setup__steps">
          <div className="agent-setup__step">
            <span className="agent-setup__number">01</span>
            <div>
              <h3>Connect your Kims Bot Agent</h3>
              <p>
                Connect the local agent on your computer to your Kims Bot
                workspace. This provides the secure link that allows the
                platform to coordinate work with your development environment.
              </p>
              <span className="agent-setup__hint">
                Your local agent must be available while computer-based tasks are running.
              </span>
            </div>
            <Check size={17} />
          </div>

          <div className="agent-setup__step">
            <span className="agent-setup__number">02</span>
            <div>
              <h3>Verify your connection</h3>
              <p>
                Confirm that your agent is online and communicating
                successfully with your Kims Bot workspace. Use the connection
                status and test controls above to check that everything is ready.
              </p>
            </div>
            <Check size={17} />
          </div>

          <div className="agent-setup__step">
            <span className="agent-setup__number">03</span>
            <div>
              <h3>Pair your device</h3>
              <p>
                Authorize your computer to establish a trusted connection
                with your Kims Bot account. Once paired, your workspace can
                securely communicate with your connected development environment.
              </p>
            </div>
            <Check size={17} />
          </div>

          <div className="agent-setup__step">
            <span className="agent-setup__number">04</span>
            <div>
              <h3>Enable VS Code integration</h3>
              <p>
                Connect the Kims Bot VS Code extension so it can receive
                assigned projects, automatically open dedicated project
                windows, carry out coding tasks, and report progress to your workspace.
              </p>
              <span className="agent-setup__hint">
                <ExternalLink size={13} />
                Your extension connection is reported by the local agent.
              </span>
            </div>
            <Check size={17} />
          </div>
        </div>
      </section>

      {cleanupTask && (
        <div
          className="agent-cleanup-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isCleaning) {
              setCleanupTask(null);
              setCleanupError(null);
            }
          }}
        >
          <section
            className="agent-cleanup-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="agent-cleanup-title"
            aria-describedby="agent-cleanup-description"
          >
            <div className="agent-cleanup-dialog__icon">
              <Trash2 size={22} />
            </div>

            <span className="agent-section-label">GENERATED FILE CLEANUP</span>
            <h2 id="agent-cleanup-title">Remove this generated project?</h2>
            <p id="agent-cleanup-description">
              This will ask your local agent to permanently delete the
              generated project folder for:
            </p>
            <div className="agent-cleanup-dialog__project">
              {cleanupTask.title}
            </div>
            <p className="agent-cleanup-dialog__warning">
              This action cannot be undone. Your source project record is not
              deleted by this action.
            </p>

            {cleanupError && (
              <div className="agent-cleanup-feedback is-error" role="alert">
                <AlertCircle size={16} />
                <span>{cleanupError}</span>
              </div>
            )}

            <div className="agent-cleanup-dialog__actions">
              <button
                type="button"
                className="agent-button agent-button--secondary"
                onClick={() => {
                  setCleanupTask(null);
                  setCleanupError(null);
                }}
                disabled={isCleaning}
              >
                Cancel
              </button>
              <button
                type="button"
                className="agent-button agent-cleanup-dialog__confirm"
                onClick={() => void handleCleanup()}
                disabled={isCleaning}
              >
                {isCleaning ? (
                  <LoaderCircle size={15} className="agent-spin" />
                ) : (
                  <Trash2 size={15} />
                )}
                {isCleaning ? 'Removing files…' : 'Confirm cleanup'}
              </button>
            </div>
          </section>
        </div>
      )}

      <footer className="agent-page__footer">
        <ShieldCheck size={15} />
        <span>
          Local execution credentials remain in this browser and are not
          displayed in the control centre. The bridge communicates with
          the agent running on your own computer.
        </span>
      </footer>
    </div>
  );
}
