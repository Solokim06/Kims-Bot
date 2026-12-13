import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock3,
  Code2,
  Copy,
  File,
  FileCode2,
  Folder,
  FolderOpen,
  LoaderCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

import type { Project, ProjectFile } from '../../types';
import {
  deleteProject,
  getProjectById,
  getProjectErrorMessage,
  queueProject,
} from '../../lib/projects';

import './ProjectDetailsPage.css';

function formatDate(value?: string): string {
  if (!value) return 'Not available';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return 'Not available';

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function getProgress(project: Project): number {
  if (project.status === 'completed') return 100;

  const percentage = project.progress?.percentage ?? 0;

  return Math.max(0, Math.min(100, percentage));
}

function getStatusLabel(status: Project['status']): string {
  const labels: Record<Project['status'], string> = {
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

function getStatusIcon(status: Project['status']) {
  if (status === 'completed') return CheckCircle2;
  if (status === 'failed') return XCircle;
  if (status === 'cancelled' || status === 'cleaned') return AlertCircle;
  if (
    status === 'planning' ||
    status === 'queued' ||
    status === 'generating' ||
    status === 'coding'
  ) {
    return LoaderCircle;
  }

  return Clock3;
}

function getFileName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path;
}

function getLanguage(path: string, language?: string): string {
  if (language) return language;

  const extension = path.split('.').pop()?.toLowerCase();

  const languages: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    jsx: 'jsx',
    py: 'python',
    css: 'css',
    html: 'html',
    json: 'json',
    md: 'markdown',
    yml: 'yaml',
    yaml: 'yaml',
    sh: 'bash',
    sql: 'sql',
    env: 'properties',
    txt: 'text',
  };

  return languages[extension ?? ''] ?? 'text';
}

function formatBytes(value?: number): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return 'Size unavailable';
  }

  if (value < 1024) return `${value} B`;

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }

  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function ProjectDetailsPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<Project | null>(null);
  const [selectedFile, setSelectedFile] = useState<ProjectFile | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isQueueing, setIsQueueing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');

  const loadProject = useCallback(
    async (quiet = false) => {
      if (!projectId) {
        setError('The project URL does not contain a valid project ID.');
        setIsLoading(false);
        return;
      }

      if (quiet) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }

      setError('');

      try {
        const result = await getProjectById(projectId);
        setProject(result);

        setSelectedFile((current) => {
          if (!result?.files?.length) return null;

          if (current) {
            const matchingFile = result.files.find(
              (file) => file.path === current.path,
            );

            if (matchingFile) return matchingFile;
          }

          return result.files[0] ?? null;
        });
      } catch (err) {
        setError(getProjectErrorMessage(err));
        setProject(null);
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  const progress = useMemo(
    () => (project ? getProgress(project) : 0),
    [project],
  );

  const files = project?.files ?? [];

  const canQueue =
    project?.status === 'draft' ||
    project?.status === 'failed' ||
    project?.status === 'cancelled';

  const StatusIcon = project ? getStatusIcon(project.status) : Clock3;

  const handleQueue = async () => {
    if (!project) return;

    setIsQueueing(true);
    setActionMessage('');
    setError('');

    try {
      const result = await queueProject(project);

      if (!result.queued) {
        setActionMessage(result.message);
        return;
      }

      setActionMessage(
        result.message || 'Project successfully added to the execution queue.',
      );

      try {
        const updatedProject = await getProjectById(project.id);

        setProject(updatedProject);

        setSelectedFile((current) => {
          if (!updatedProject.files.length) return null;

          if (current) {
            const matchingFile = updatedProject.files.find(
              (file) => file.path === current.path,
            );

            if (matchingFile) return matchingFile;
          }

          return updatedProject.files[0] ?? null;
        });
      } catch {
        setActionMessage(
          `${result.message || 'Project successfully added to the execution queue.'} The latest project status could not be refreshed. Please refresh the page to retrieve it.`,
        );
      }
    } catch (err) {
      setError(getProjectErrorMessage(err));
    } finally {
      setIsQueueing(false);
    }
  };

  const handleDelete = async () => {
    if (!project) return;

    const confirmed = window.confirm(
      `Delete "${project.title}"? This action cannot be undone.`,
    );

    if (!confirmed) return;

    setIsDeleting(true);
    setError('');

    try {
      await deleteProject(project.id);
      navigate('/projects', {
        replace: true,
        state: { message: 'Project deleted successfully.' },
      });
    } catch (err) {
      setError(getProjectErrorMessage(err));
      setIsDeleting(false);
    }
  };

  const handleCopy = async () => {
    if (!selectedFile) return;

    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopied(true);

      window.setTimeout(() => {
        setCopied(false);
      }, 1800);
    } catch {
      setError('Unable to access the clipboard. Copy the code manually.');
    }
  };

  if (isLoading) {
    return (
      <main className="project-details-page">
        <div className="project-details-loading">
          <LoaderCircle size={30} className="project-details-spinner" />
          <span>Loading project workspace...</span>
        </div>
      </main>
    );
  }

  if (!project) {
    return (
      <main className="project-details-page">
        <div className="project-details-error-state">
          <div className="project-details-error-icon">
            <AlertCircle size={27} />
          </div>

          <span className="project-details-eyebrow">PROJECT WORKSPACE</span>
          <h1>Project unavailable</h1>
          <p>
            {error ||
              'This project could not be found or you do not have permission to access it.'}
          </p>

          <div className="project-details-error-actions">
            <button
              type="button"
              className="project-details-secondary-button"
              onClick={() => void loadProject()}
            >
              <RefreshCw size={15} />
              Try again
            </button>

            <button
              type="button"
              className="project-details-primary-button"
              onClick={() => navigate('/projects')}
            >
              <ArrowLeft size={15} />
              Back to projects
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="project-details-page">
      <div className="project-details-breadcrumb">
        <button
          type="button"
          className="project-details-back"
          onClick={() => navigate('/projects')}
        >
          <ArrowLeft size={16} />
          Projects
        </button>

        <span className="project-details-breadcrumb-separator">/</span>
        <span className="project-details-breadcrumb-current">
          {project.title}
        </span>
      </div>

      <header className="project-details-heading">
        <div className="project-details-heading-copy">
          <div className="project-details-eyebrow">
            <span className="project-details-eyebrow-dot" />
            PROJECT WORKSPACE
          </div>

          <h1>{project.title}</h1>

          <p>
            {project.summary ||
              project.description ||
              'Project details and execution workspace.'}
          </p>

          <div className="project-details-heading-meta">
            <span className={`project-details-status status-${project.status}`}>
              <StatusIcon size={13} />
              {getStatusLabel(project.status)}
            </span>

            <span className="project-details-meta-divider" />

            <span>{project.stack}</span>

            <span className="project-details-meta-divider" />

            <span>{files.length} files</span>
          </div>
        </div>

        <div className="project-details-heading-actions">
          <button
            type="button"
            className="project-details-icon-button"
            onClick={() => void loadProject(true)}
            disabled={isRefreshing}
            title="Refresh project"
            aria-label="Refresh project"
          >
            <RefreshCw
              size={16}
              className={isRefreshing ? 'project-details-spinner' : ''}
            />
          </button>

          {canQueue && (
            <button
              type="button"
              className="project-details-primary-button"
              onClick={() => void handleQueue()}
              disabled={isQueueing || files.length === 0}
            >
              {isQueueing ? (
                <LoaderCircle size={16} className="project-details-spinner" />
              ) : (
                <Play size={15} />
              )}
              {isQueueing ? 'Queueing...' : 'Queue project'}
            </button>
          )}

          <button
            type="button"
            className="project-details-delete-button"
            onClick={() => void handleDelete()}
            disabled={isDeleting}
            title="Delete project"
            aria-label="Delete project"
          >
            {isDeleting ? (
              <LoaderCircle size={16} className="project-details-spinner" />
            ) : (
              <Trash2 size={16} />
            )}
          </button>
        </div>
      </header>

      {error && (
        <div className="project-details-alert project-details-alert-error">
          <AlertCircle size={17} />
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError('')}
            aria-label="Dismiss error"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {actionMessage && (
        <div className="project-details-alert project-details-alert-success">
          <CheckCircle2 size={17} />
          <span>{actionMessage}</span>
          <button
            type="button"
            onClick={() => setActionMessage('')}
            aria-label="Dismiss message"
          >
            <X size={15} />
          </button>
        </div>
      )}

      <section className="project-details-metrics">
        <article className="project-details-metric">
          <div className="project-details-metric-icon">
            <FileCode2 size={18} />
          </div>
          <div>
            <span className="project-details-metric-label">Generated files</span>
            <strong>{files.length}</strong>
          </div>
        </article>

        <article className="project-details-metric">
          <div className="project-details-metric-icon">
            <ActivityIcon />
          </div>
          <div>
            <span className="project-details-metric-label">Progress</span>
            <strong>{progress}%</strong>
          </div>
        </article>

        <article className="project-details-metric">
          <div className="project-details-metric-icon">
            <Clock3 size={18} />
          </div>
          <div>
            <span className="project-details-metric-label">Last updated</span>
            <strong className="project-details-metric-date">
              {formatDate(project.updatedAt || project.createdAt)}
            </strong>
          </div>
        </article>

        <article className="project-details-metric">
          <div className="project-details-metric-icon">
            <Code2 size={18} />
          </div>
          <div>
            <span className="project-details-metric-label">Technology</span>
            <strong className="project-details-metric-stack">
              {project.stack}
            </strong>
          </div>
        </article>
      </section>

      <section className="project-details-progress-card">
        <div className="project-details-progress-top">
          <div>
            <span className="project-details-section-eyebrow">
              EXECUTION OVERVIEW
            </span>
            <h2>Project progress</h2>
          </div>

          <strong>{progress}%</strong>
        </div>

        <div
          className="project-details-progress-track"
          role="progressbar"
          aria-label="Project completion"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="project-details-progress-fill"
            style={{ width: `${progress}%` }}
          />
        </div>

        <div className="project-details-progress-bottom">
          <span>
            {project.progress?.message ||
              (project.status === 'completed'
                ? 'All reported project tasks are complete.'
                : 'Progress will update as execution information becomes available.')}
          </span>

          <span>
            {project.progress
              ? `${project.progress.filesDone} / ${project.progress.totalFiles} files`
              : `${files.length} available files`}
          </span>
        </div>

        {project.progress?.file && (
          <div className="project-details-current-file">
            <Terminal size={14} />
            <span>Current file:</span>
            <code>{project.progress.file}</code>
            {project.progress.line !== undefined && (
              <span>Line {project.progress.line}</span>
            )}
          </div>
        )}
      </section>

      {project.error && (
        <section className="project-details-failure-card">
          <div className="project-details-failure-icon">
            <AlertCircle size={19} />
          </div>

          <div>
            <h3>Execution reported an error</h3>
            <p>{project.error}</p>
          </div>

          {canQueue && (
            <button
              type="button"
              className="project-details-secondary-button"
              onClick={() => void handleQueue()}
              disabled={isQueueing || files.length === 0}
            >
              <RotateCcw size={15} />
              Retry
            </button>
          )}
        </section>
      )}

      <section className="project-details-content">
        <div className="project-details-file-panel">
          <div className="project-details-panel-heading">
            <div>
              <span className="project-details-section-eyebrow">
                PROJECT SOURCE
              </span>
              <h2>Files</h2>
            </div>

            <span className="project-details-file-count">
              {files.length} {files.length === 1 ? 'file' : 'files'}
            </span>
          </div>

          {files.length > 0 ? (
            <div className="project-details-file-list">
              {files.map((file) => {
                const active = selectedFile?.path === file.path;

                return (
                  <button
                    type="button"
                    key={file.path}
                    className={`project-details-file-item ${
                      active ? 'active' : ''
                    }`}
                    onClick={() => setSelectedFile(file)}
                  >
                    <File size={16} />
                    <span className="project-details-file-name">
                      {getFileName(file.path)}
                    </span>
                    <span className="project-details-file-size">
                      {formatBytes(file.size)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="project-details-no-files">
              <Folder size={24} />
              <strong>No project files</strong>
              <span>
                This project does not currently contain generated files.
              </span>
            </div>
          )}
        </div>

        <div className="project-details-code-panel">
          <div className="project-details-code-heading">
            <div className="project-details-code-file">
              {selectedFile ? (
                <FolderOpen size={16} />
              ) : (
                <Folder size={16} />
              )}

              <div>
                <strong>
                  {selectedFile ? getFileName(selectedFile.path) : 'Code preview'}
                </strong>
                <span>
                  {selectedFile?.path || 'Select a file to inspect its contents'}
                </span>
              </div>
            </div>

            {selectedFile && (
              <button
                type="button"
                className="project-details-copy-button"
                onClick={() => void handleCopy()}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy code'}
              </button>
            )}
          </div>

          {selectedFile ? (
            <div className="project-details-code-body">
              <div className="project-details-code-toolbar">
                <span>{getLanguage(selectedFile.path, selectedFile.language)}</span>
                <span>{formatBytes(selectedFile.size)}</span>
              </div>

              <pre>
                <code>{selectedFile.content}</code>
              </pre>
            </div>
          ) : (
            <div className="project-details-code-empty">
              <Code2 size={32} />
              <strong>Code preview</strong>
              <span>
                Choose a file from the project explorer to view its contents.
              </span>
            </div>
          )}
        </div>
      </section>

      <section className="project-details-information">
        <div>
          <span className="project-details-section-eyebrow">
            PROJECT INFORMATION
          </span>
          <h2>Details</h2>
        </div>

        <div className="project-details-information-grid">
          <div>
            <span>Project ID</span>
            <code>{project.id}</code>
          </div>

          <div>
            <span>Created</span>
            <strong>{formatDate(project.createdAt)}</strong>
          </div>

          <div>
            <span>Last updated</span>
            <strong>{formatDate(project.updatedAt)}</strong>
          </div>

          <div>
            <span>Completed</span>
            <strong>{formatDate(project.completedAt)}</strong>
          </div>

          <div>
            <span>Technology stack</span>
            <strong>{project.stack}</strong>
          </div>

          <div>
            <span>Project status</span>
            <strong>{getStatusLabel(project.status)}</strong>
          </div>
        </div>

        <div className="project-details-description">
          <span>Description</span>
          <p>{project.description || 'No description provided.'}</p>
        </div>
      </section>

      <footer className="project-details-footer">
        <span>
          Project information is retrieved from the configured Kims Bot API.
        </span>

        <button
          type="button"
          onClick={() => void loadProject(true)}
          disabled={isRefreshing}
        >
          <RefreshCw
            size={14}
            className={isRefreshing ? 'project-details-spinner' : ''}
          />
          Refresh workspace
        </button>
      </footer>
    </main>
  );
}

function ActivityIcon() {
  return <Code2 size={18} />;
}

export default ProjectDetailsPage;
