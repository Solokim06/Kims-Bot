import './projects.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  Clock3,
  Code2,
  FileCode2,
  FolderKanban,
  Layers3,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';

import { useProjects } from '../../hooks/useProjects';
import type { ProjectSummary, ProjectStatus } from '../../types';

const statusOptions: Array<{
  value: ProjectStatus | 'all';
  label: string;
}> = [
  { value: 'all', label: 'All projects' },
  { value: 'draft', label: 'Drafts' },
  { value: 'planning', label: 'Planning' },
  { value: 'queued', label: 'Queued' },
  { value: 'generating', label: 'Generating' },
  { value: 'coding', label: 'Coding' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'cleaned', label: 'Cleaned' },
];

function statusLabel(status: ProjectStatus) {
  return statusOptions.find((option) => option.value === status)?.label
    ?? status;
}

function statusClass(status: ProjectStatus) {
  return `projects-status projects-status--${status}`;
}

function formatDate(value?: string) {
  if (!value) return 'Date unavailable';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return 'Date unavailable';

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

function progressValue(project: ProjectSummary) {
  if (project.status === 'completed') return 100;

  const value = project.progress?.percentage;

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(100, value));
}

function ProjectCard({
  onCancel,
  project,
  onQueue,
  onDelete,
  onOpen,
  queueing,
  deleting,
}: {
  project: ProjectSummary;
  onQueue: (id: string) => void;
  onCancel: (project: ProjectSummary) => Promise<void>;
  onDelete: (project: ProjectSummary) => void;
  onOpen: (id: string) => void;
  queueing: boolean;
  deleting: boolean;
}) {
  const [cancelling, setCancelling] = useState(false);

  const canQueue =
    ['draft', 'failed', 'cancelled'].includes(project.status) &&
    project.fileCount > 0;

  const isRunning = ['planning', 'queued', 'generating', 'coding'].includes(project.status);

  const progress = progressValue(project);

  return (
    <article className="projects-card">
      <div className="projects-card__top">
        <div className="projects-card__icon">
          <Code2 size={19} />
        </div>

        <span className={statusClass(project.status)}>
          <span />
          {statusLabel(project.status)}
        </span>
      </div>

      <div className="projects-card__content">
        <h3>{project.title}</h3>

        <p>
          {project.summary || project.description}
        </p>
      </div>

      <div className="projects-card__metadata">
        <span>
          <Layers3 size={13} />
          {project.stack || 'Stack not specified'}
        </span>

        <span>
          <FileCode2 size={13} />
          {project.fileCount} files
        </span>

        <span>
          <Clock3 size={13} />
          {formatDate(project.updatedAt || project.createdAt)}
        </span>
      </div>

      {isRunning && (
        <div className="projects-card__progress">
          <div className="projects-card__progress-heading">
            <span>Execution progress</span>
            <strong>{progress}%</strong>
          </div>

          <div className="projects-progress-track">
            <span style={{ width: `${progress}%` }} />
          </div>

          {project.progress?.message && (
            <small>{project.progress.message}</small>
          )}
        </div>
      )}

      {project.status === 'failed' && project.error && (
        <div className="projects-card__error">
          <AlertCircle size={14} />
          <span>{project.error}</span>
        </div>
      )}

      <div className="projects-card__footer">
        <span className="projects-card__file-count">
          {project.fileCount > 0
            ? `${project.fileCount} generated ${project.fileCount === 1 ? 'file' : 'files'}`
            : 'No generated files'}
        </span>

        <div className="projects-card__actions">
          <button
            type="button"
            className="projects-card__open"
            onClick={() => onOpen(project.id)}
          >
            <ArrowRight size={14} />
            Open
          </button>

          {canQueue && (
            <button
              type="button"
              className="projects-card__queue"
              disabled={queueing || deleting}
              onClick={() => onQueue(project.id)}
            >
              {queueing ? (
                <LoaderCircle size={14} className="projects-spin" />
              ) : (
                <Zap size={14} />
              )}
              Queue
            </button>
          )}

          {isRunning && (
            <button
              type="button"
              className="projects-card__queue"
              title="Cancel project generation"
              disabled={cancelling}
              onClick={async () => {
                const confirmed = window.confirm(
                  `Cancel generation for "${project.title}"? Any files already generated will be preserved.`,
                );
                if (!confirmed) return;

                setCancelling(true);
                try {
                  await onCancel(project);
                } finally {
                  setCancelling(false);
                }
              }}
            >
              {cancelling ? (
                <LoaderCircle size={14} className="projects-spin" />
              ) : (
                <X size={14} />
              )}
              {cancelling ? 'Cancelling…' : 'Cancel'}
            </button>
          )}

          <button
            type="button"
            className="projects-card__delete"
            title="Delete project"
            aria-label={`Delete ${project.title}`}
            disabled={queueing || deleting}
            onClick={() => onDelete(project)}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>
    </article>
  );
}

function CreateProjectPanel({
  onClose,
  onCreate,
  isCreating,
  returnFocusRef,
}: {
  onClose: () => void;
  onCreate: (input: {
    title: string;
    description: string;
    stack: string;
    requirements?: string[];
    constraints?: string[];
    maxFiles: number;
  }) => Promise<void>;
  isCreating: boolean;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const panelRef = useRef<HTMLElement>(null);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stack, setStack] = useState('');
  const [requirements, setRequirements] = useState('');
  const [constraints, setConstraints] = useState('');
  const [maxFiles, setMaxFiles] = useState('20');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const getFocusableElements = () =>
      Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getAttribute('aria-hidden') !== 'true');

    const focusable = getFocusableElements();
    (focusable[0] ?? panel).focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (!isCreating) {
          event.preventDefault();
          onClose();
        }
        return;
      }

      if (event.key !== 'Tab') return;

      const elements = getFocusableElements();

      if (elements.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }

      const first = elements[0];
      const last = elements[elements.length - 1];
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
      returnFocusRef.current?.focus();
    };
  }, [isCreating, onClose, returnFocusRef]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (title.trim().length < 2) {
      setFormError('Enter a project name containing at least 2 characters.');
      return;
    }

    if (description.trim().length < 10) {
      setFormError('Describe what you want to build in at least 10 characters.');
      return;
    }

    if (!stack.trim()) {
      setFormError('Specify the technologies you want to use.');
      return;
    }

    const parsedMaxFiles = Number(maxFiles);

    if (
      !Number.isInteger(parsedMaxFiles) ||
      parsedMaxFiles < 1 ||
      parsedMaxFiles > 20
    ) {
      setFormError('Choose a file limit between 1 and 20.');
      return;
    }

    try {
      await onCreate({
        title: title.trim(),
        description: description.trim(),
        stack: stack.trim(),
        requirements: requirements
          .split('\n')
          .map((item) => item.trim())
          .filter(Boolean),
        constraints: constraints
          .split('\n')
          .map((item) => item.trim())
          .filter(Boolean),
        maxFiles: parsedMaxFiles,
      });
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'The project could not be planned.',
      );
    }
  }

  return (
    <div
      className="projects-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isCreating) {
          onClose();
        }
      }}
    >
      <section
        ref={panelRef}
        className="projects-create-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="projects-create-title"
        aria-describedby="projects-create-description"
        tabIndex={-1}
      >
        <div className="projects-create-panel__heading">
          <div>
            <span className="projects-eyebrow">
              <Sparkles size={13} />
              AI PROJECT PLANNER
            </span>
            <h2 id="projects-create-title">Create a project</h2>
            <p id="projects-create-description">
              Describe your idea. Kims Bot will use the project
              planning service to generate a structured implementation.
            </p>
          </div>

          <button
            type="button"
            className="projects-icon-button"
            onClick={onClose}
            disabled={isCreating}
            aria-label="Close project form"
          >
            <X size={18} />
          </button>
        </div>

        <form className="projects-create-form" onSubmit={submit}>
          <label className="projects-floating-field">
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder=" "
              maxLength={100}
              required
            />
            <span className="projects-floating-label">Project name</span>
          </label>

          <label className="projects-floating-field projects-floating-field--multiline">
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder=" "
              rows={5}
              maxLength={20000}
              required
            />
            <span className="projects-floating-label">Project description</span>
            <small>{description.length.toLocaleString()} / 20,000</small>
          </label>

          <label className="projects-floating-field">
            <input
              value={stack}
              onChange={(event) => setStack(event.target.value)}
              placeholder=" "
              maxLength={300}
              required
            />
            <span className="projects-floating-label">Technology stack</span>
          </label>

          <label className="projects-floating-field projects-floating-field--multiline">
            <textarea
              value={requirements}
              onChange={(event) => setRequirements(event.target.value)}
              placeholder=" "
              rows={3}
            />
            <span className="projects-floating-label">Requirements</span>
            <small>Optional — one requirement per line.</small>
          </label>

          <label className="projects-floating-field projects-floating-field--multiline">
            <textarea
              value={constraints}
              onChange={(event) => setConstraints(event.target.value)}
              placeholder=" "
              rows={3}
            />
            <span className="projects-floating-label">Constraints and preferences</span>
            <small>Optional — one constraint per line.</small>
          </label>

          <label>
            Maximum generated files
            <select
              value={maxFiles}
              onChange={(event) => setMaxFiles(event.target.value)}
            >
              {[5, 10, 15, 20].map((value) => (
                <option key={value} value={value}>
                  {value} files
                </option>
              ))}
            </select>
          </label>

          {formError && (
            <div className="projects-form-error" role="alert">
              <AlertCircle size={15} />
              {formError}
            </div>
          )}

          <div className="projects-create-form__actions">
            <button
              type="button"
              className="projects-cancel-button"
              onClick={onClose}
              disabled={isCreating}
            >
              Cancel
            </button>

            <button
              type="submit"
              className="projects-submit-button"
              disabled={isCreating}
            >
              {isCreating ? (
                <>
                  <LoaderCircle size={16} className="projects-spin" />
                  Planning project...
                </>
              ) : (
                <>
                  <Sparkles size={15} />
                  Generate project plan
                </>
              )}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default function ProjectsPage() {
  const navigate = useNavigate();
  const {
    projects,
    filteredProjects,
    isLoading,
    isCreating,
    isDeleting,
    isQueueing,
    error,
    search,
    statusFilter,
    setSearch,
    setStatusFilter,
    refresh,
    create,
    queue,
    cancel,
    remove,
    clearError,
  } = useProjects();

  const [showCreatePanel, setShowCreatePanel] = useState(false);
  const createProjectButtonRef = useRef<HTMLButtonElement>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);

  const totals = useMemo(() => ({
    total: projects.length,
    active: projects.filter((project) =>
      ['planning', 'queued', 'generating', 'coding'].includes(project.status),
    ).length,
    completed: projects.filter(
      (project) => project.status === 'completed',
    ).length,
    failed: projects.filter(
      (project) => project.status === 'failed',
    ).length,
  }), [projects]);

  async function handleCreate(input: {
    title: string;
    description: string;
    stack: string;
    requirements?: string[];
    constraints?: string[];
    maxFiles: number;
  }) {
    const result = await create(input);

    setShowCreatePanel(false);
    setActionError(null);
    setActionMessage(
      `Project plan created: ${result.project.title}`,
    );
  }

  async function handleQueue(projectId: string) {
    setBusyProjectId(projectId);
    setActionError(null);
    setActionMessage(null);

    try {
      await queue(projectId);
      setActionMessage('Project successfully added to the execution queue.');
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Unable to queue this project.',
      );
    } finally {
      setBusyProjectId(null);
    }
  }

  async function handleCancel(project: ProjectSummary) {
    setBusyProjectId(project.id);
    setActionError(null);
    setActionMessage(null);

    try {
      await cancel(project.id);
      setActionMessage(
        `Generation cancelled for "${project.title}". Existing files were preserved.`,
      );
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Unable to cancel this project.',
      );
    } finally {
      setBusyProjectId(null);
    }
  }

  async function handleDelete(project: ProjectSummary) {
    const confirmed = window.confirm(
      `Delete "${project.title}"? This action cannot be undone.`,
    );

    if (!confirmed) return;

    setBusyProjectId(project.id);
    setActionError(null);
    setActionMessage(null);

    try {
      await remove(project.id);
      setActionMessage(`"${project.title}" was deleted.`);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : 'Unable to delete this project.',
      );
    } finally {
      setBusyProjectId(null);
    }
  }

  const hasProjects = projects.length > 0;

  return (
    <div className="projects-page">
      <section className="projects-heading">
        <div>
          <span className="projects-eyebrow">
            <FolderKanban size={13} />
            PROJECT MANAGEMENT
          </span>

          <h1>Projects</h1>

          <p>
            Plan, organize and execute your software projects
            from one development workspace.
          </p>
        </div>

        <div className="projects-heading__actions">
          <button
            type="button"
            className="projects-refresh-button"
            onClick={() => {
              clearError();
              setActionError(null);
              void refresh();
            }}
            disabled={isLoading}
          >
            <RefreshCw
              size={15}
              className={isLoading ? 'projects-spin' : ''}
            />
            Refresh
          </button>

          <button
            ref={createProjectButtonRef}
            type="button"
            className="projects-create-button"
            onClick={() => {
              setActionMessage(null);
              setActionError(null);
              setShowCreatePanel(true);
            }}
          >
            <Plus size={16} />
            New project
          </button>
        </div>
      </section>

      <section className="projects-summary">
        <article>
          <div className="projects-summary__icon projects-summary__icon--violet">
            <FolderKanban size={18} />
          </div>
          <div>
            <span>Total projects</span>
            <strong>{totals.total}</strong>
          </div>
        </article>

        <article>
          <div className="projects-summary__icon projects-summary__icon--cyan">
            <Activity size={18} />
          </div>
          <div>
            <span>In progress</span>
            <strong>{totals.active}</strong>
          </div>
        </article>

        <article>
          <div className="projects-summary__icon projects-summary__icon--green">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <span>Completed</span>
            <strong>{totals.completed}</strong>
          </div>
        </article>

        <article>
          <div className="projects-summary__icon projects-summary__icon--amber">
            <AlertCircle size={18} />
          </div>
          <div>
            <span>Failed</span>
            <strong>{totals.failed}</strong>
          </div>
        </article>
      </section>

      {(actionMessage || actionError || error) && (
        <div
          className={`projects-feedback ${
            actionError || error
              ? 'projects-feedback--error'
              : 'projects-feedback--success'
          }`}
          role="status"
        >
          {actionError || error ? (
            <AlertCircle size={16} />
          ) : (
            <CheckCircle2 size={16} />
          )}

          <span>{actionError || error || actionMessage}</span>

          <button
            type="button"
            onClick={() => {
              setActionMessage(null);
              setActionError(null);
              clearError();
            }}
            aria-label="Dismiss message"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <section className="projects-workspace">
        <div className="projects-toolbar">
          <div className="projects-toolbar__title">
            <h2>Your projects</h2>
            <span>{filteredProjects.length} results</span>
          </div>

          <div className="projects-toolbar__filters">
            <label className="projects-search">
              <Search size={16} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search projects..."
                aria-label="Search projects"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </label>

            <select
              className="projects-filter"
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(
                  event.target.value as ProjectStatus | 'all',
                )
              }
              aria-label="Filter projects by status"
            >
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isLoading ? (
          <div className="projects-state">
            <LoaderCircle size={26} className="projects-spin" />
            <h3>Loading your projects</h3>
            <p>Retrieving your project workspace...</p>
          </div>
        ) : !hasProjects ? (
          <div className="projects-empty">
            <div className="projects-empty__visual">
              <FolderKanban size={27} />
              <span><Sparkles size={14} /></span>
            </div>

            <span className="projects-eyebrow">YOUR WORKSPACE STARTS HERE</span>

            <h3>No projects yet</h3>

            <p>
              Create your first project and let the AI planner
              turn your software idea into a structured implementation.
            </p>

            <button
              ref={createProjectButtonRef}
              type="button"
              className="projects-create-button"
              onClick={() => setShowCreatePanel(true)}
            >
              <Plus size={16} />
              Create your first project
            </button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="projects-state">
            <Search size={25} />
            <h3>No matching projects</h3>
            <p>
              Try another search term or choose a different status filter.
            </p>
            <button
              type="button"
              className="projects-text-button"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
              }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="projects-grid">
            {filteredProjects.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                onQueue={handleQueue}
                onCancel={handleCancel}
                onDelete={handleDelete}
                onOpen={(id) => navigate(`/projects/${id}`)}
                queueing={
                  isQueueing && busyProjectId === project.id
                }
                deleting={
                  isDeleting && busyProjectId === project.id
                }
              />
            ))}
          </div>
        )}
      </section>

      <section className="projects-execution-note">
        <div className="projects-execution-note__icon">
          <Zap size={18} />
        </div>
        <div>
          <strong>From plan to execution</strong>
          <p>
            Generated project files can be sent to your paired
            local development agent for execution.
          </p>
        </div>
        <span>
          <CheckCircle2 size={13} />
          Local agent workflow
        </span>
      </section>

      {showCreatePanel && (
        <CreateProjectPanel
          onClose={() => setShowCreatePanel(false)}
          onCreate={handleCreate}
          isCreating={isCreating}
          returnFocusRef={createProjectButtonRef}
        />
      )}
    </div>
  );
}
