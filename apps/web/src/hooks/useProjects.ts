import {  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';

import {
  cancelProjectJob,
  createProjectPlan,
  deleteProject,
  getProjectById,
  getProjectErrorMessage,
  getProjects,
  queueProject,
} from '../lib/projects';

import type {
  CreateProjectInput,
} from '../lib/projects';

import type {
  Project,
  ProjectSummary,
  ProjectPlanResponse,
  ProjectStatus,
} from '../types';

function toProjectSummary(project: Project): ProjectSummary {
  const { files, ...summary } = project;
  return { ...summary, fileCount: files.length };
}

export interface UseProjectsOptions {
  autoLoad?: boolean;
  initialStatus?: ProjectStatus;
}

export interface UseProjectsResult {
  projects: ProjectSummary[];
  filteredProjects: ProjectSummary[];
  isLoading: boolean;
  isCreating: boolean;
  isDeleting: boolean;
  isQueueing: boolean;
  error: string | null;
  search: string;
  statusFilter: ProjectStatus | 'all';
  setSearch: (value: string) => void;
  setStatusFilter: (value: ProjectStatus | 'all') => void;
  refresh: () => Promise<void>;
  create: (input: CreateProjectInput) => Promise<ProjectPlanResponse>;
  queue: (projectId: string) => Promise<void>;
  remove: (projectId: string) => Promise<void>;
  clearError: () => void;
  replaceProject: (project: Project) => void;
}

export function useProjects(
  options: UseProjectsOptions = {},
): UseProjectsResult {
  const {
    autoLoad = true,
    initialStatus,
  } = options;

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [isLoading, setIsLoading] = useState(autoLoad);
  const [isCreating, setIsCreating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isQueueing, setIsQueueing] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    ProjectStatus | 'all'
  >(initialStatus ?? 'all');

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const result = await getProjects();
      setProjects(result);
    } catch (err) {
      setError(getProjectErrorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!autoLoad) {
      setIsLoading(false);
      return;
    }

    void refresh();
  }, [autoLoad, refresh]);

  const create = useCallback(
    async (input: CreateProjectInput) => {
      setIsCreating(true);
      setError(null);

      try {
        const response = await createProjectPlan(input);

        setProjects((current) => {
          const exists = current.some(
            (project) => project.id === response.project.id,
          );

          if (exists) {
            return current.map((project) =>
              project.id === response.project.id
                ? toProjectSummary(response.project)
                : project,
            );
          }

          return [toProjectSummary(response.project), ...current];
        });

        // Creating the plan is only the first step. Automatically submit
        // it to the cloud queue so the local agent can generate the files.
        try {
          await queueProject(response.project);
        } catch (queueError) {
          const message = getProjectErrorMessage(queueError);
          setError(`Project created, but execution could not be started: ${message}`);
          return response;
        }

        // Retrieve the server's current status after queueing.
        try {
          const queuedProject = await getProjectById(response.project.id);

          setProjects((current) =>
            current.map((project) =>
              project.id === queuedProject.id ? toProjectSummary(queuedProject) : project,
            ),
          );

          return { ...response, project: queuedProject };
        } catch {
          setError(
            "Project queued successfully, but its latest status could not be refreshed. Use Refresh to retrieve the server status.",
          );
          return response;
        }
      } catch (err) {
        const message = getProjectErrorMessage(err);
        setError(message);
        throw new Error(message);
      } finally {
        setIsCreating(false);
      }
    },
    [],
  );

  const queue = useCallback(async (projectId: string) => {
    setIsQueueing(true);
    setError(null);

    try {
      const projectSummary = projects.find((item) => item.id === projectId);

      if (!projectSummary) {
        throw new Error(
          'This project is not available in the current workspace. Refresh your projects and try again.',
        );
      }

      // The list contains summaries; queueing requires the complete project.
      const project = await getProjectById(projectId);
      await queueProject(project);

      try {
        const updatedProject = await getProjectById(projectId);

        setProjects((current) =>
          current.map((item) =>
            item.id === projectId ? toProjectSummary(updatedProject) : item,
          ),
        );
      } catch {
        setError(
          'The project was queued successfully, but its latest status could not be refreshed. Use Refresh to retrieve the server status.',
        );
      }
    } catch (err) {
      const message = getProjectErrorMessage(err);
      setError(message);
      throw new Error(message);
    } finally {
      setIsQueueing(false);
    }
  }, [projects]);

  const cancel = useCallback(async (projectId: string) => {
    setError(null);

    try {
      await cancelProjectJob(projectId);

      const updatedProject = await getProjectById(projectId);
      setProjects((current) =>
        current.map((item) =>
          item.id === projectId ? toProjectSummary(updatedProject) : item,
        ),
      );
    } catch (err) {
      const message = getProjectErrorMessage(err);
      setError(message);
      throw new Error(message);
    }
  }, []);

  const remove = useCallback(async (projectId: string) => {
    setIsDeleting(true);
    setError(null);

    try {
      await deleteProject(projectId);

      setProjects((current) =>
        current.filter((project) => project.id !== projectId),
      );
    } catch (err) {
      const message = getProjectErrorMessage(err);
      setError(message);
      throw new Error(message);
    } finally {
      setIsDeleting(false);
    }
  }, []);

  const replaceProject = useCallback((project: Project) => {
    setProjects((current) => {
      const exists = current.some(
        (item) => item.id === project.id,
      );

      if (!exists) {
        return [toProjectSummary(project), ...current];
      }

      return current.map((item) =>
        item.id === project.id ? toProjectSummary(project) : item,
      );
    });
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const filteredProjects = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    return projects.filter((project) => {
      const matchesStatus =
        statusFilter === 'all' ||
        project.status === statusFilter;

      const searchableText = [
        project.title,
        project.description,
        project.summary ?? '',
        project.stack,
      ]
        .join(' ')
        .toLowerCase();

      const matchesSearch =
        !normalizedSearch ||
        searchableText.includes(normalizedSearch);

      return matchesStatus && matchesSearch;
    });
  }, [projects, search, statusFilter]);

  return {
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
    replaceProject,
  };
}
