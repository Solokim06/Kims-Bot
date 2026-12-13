import { api, ApiError } from './api';

import type {
  Project,
  ProjectFile,
  ProjectSummary,
  ProjectPlanRequest,
  ProjectPlanResponse,
  ProjectStatus,
} from '../types';

const MAX_PROJECT_FILES = 20;
const MAX_FILE_CONTENT_LENGTH = 1_000_000;
const MAX_DESCRIPTION_LENGTH = 20_000;
const ALLOWED_STATUSES: ProjectStatus[] = [
  'draft',
  'planning',
  'queued',
  'generating',
  'coding',
  'completed',
  'failed',
  'cancelled',
  'cleaned',
];

export interface CreateProjectInput {
  title: string;
  description: string;
  stack: string;
  requirements?: string[];
  constraints?: string[];
  maxFiles?: number;
}

export interface ProjectValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  fileCount: number;
  totalCharacters: number;
}

export interface ProjectQueueResult {
  queued: boolean;
  message: string;
}

export interface ProjectListOptions {
  status?: ProjectStatus;
  search?: string;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\r\n/g, '\n');
}

function validateProjectFilePath(path: string): string | null {
  const normalized = path.trim().replace(/\\/g, '/');

  if (!normalized) {
    return 'A project file has an empty path.';
  }

  if (normalized.startsWith('/')) {
    return `Absolute file paths are not allowed: ${path}`;
  }

  if (/^[a-zA-Z]:/.test(normalized)) {
    return `Drive-based file paths are not allowed: ${path}`;
  }

  const segments = normalized.split('/');

  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return `Unsafe or invalid file path: ${path}`;
  }

  if (normalized.includes('\0')) {
    return `Invalid null character in file path: ${path}`;
  }

  return null;
}

function normalizeFile(file: ProjectFile): ProjectFile {
  return {
    path: file.path.trim().replace(/\\/g, '/'),
    content: file.content,
    language: file.language,
    size: file.content.length,
  };
}

export function validateProjectFiles(
  files: ProjectFile[],
  options: { enforceFileCountLimit?: boolean } = {},
): ProjectValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const seenPaths = new Set<string>();

  let totalCharacters = 0;

  if (!Array.isArray(files)) {
    errors.push('The project file collection is invalid.');

    return {
      valid: false,
      errors,
      warnings,
      fileCount: 0,
      totalCharacters: 0,
    };
  }

  if (files.length === 0) {
    errors.push('The project must contain at least one file.');
  }

  if (
    options.enforceFileCountLimit !== false &&
    files.length > MAX_PROJECT_FILES
  ) {
    errors.push(
      `A project can contain at most ${MAX_PROJECT_FILES} files.`,
    );
  }

  for (const file of files) {
    if (!file || typeof file !== 'object') {
      errors.push('The project contains an invalid file entry.');
      continue;
    }

    if (typeof file.path !== 'string') {
      errors.push('Every project file must have a string path.');
      continue;
    }

    const pathError = validateProjectFilePath(file.path);

    if (pathError) {
      errors.push(pathError);
      continue;
    }

    const normalizedPath = file.path.trim().replace(/\\/g, '/');
    const duplicateKey = normalizedPath.toLowerCase();

    if (seenPaths.has(duplicateKey)) {
      errors.push(`Duplicate project file path: ${normalizedPath}`);
    }

    seenPaths.add(duplicateKey);

    if (typeof file.content !== 'string') {
      errors.push(`Invalid content for ${normalizedPath}.`);
      continue;
    }

    if (file.content.length > MAX_FILE_CONTENT_LENGTH) {
      errors.push(
        `${normalizedPath} exceeds the 1 MB content limit.`,
      );
    }

    totalCharacters += file.content.length;

    if (file.content.trim().length === 0) {
      warnings.push(`${normalizedPath} is empty.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    fileCount: files.length,
    totalCharacters,
  };
}

function validateProject(project: Project): Project {
  if (!project || typeof project !== 'object') {
    throw new Error('The server returned an invalid project.');
  }

  if (typeof project.id !== 'string' || !project.id.trim()) {
    throw new Error('The project is missing its unique identifier.');
  }

  if (
    typeof project.title !== 'string' ||
    project.title.trim().length < 2 ||
    project.title.length > 100
  ) {
    throw new Error('The project has an invalid title.');
  }

  if (
    typeof project.description !== 'string' ||
    project.description.trim().length < 10 ||
    project.description.length > MAX_DESCRIPTION_LENGTH
  ) {
    throw new Error('The project has an invalid description.');
  }

  if (typeof project.stack !== 'string' || !project.stack.trim()) {
    throw new Error('The project is missing its technology stack.');
  }

  if (!Array.isArray(project.files)) {
    throw new Error('The server returned an invalid project file collection.');
  }

  if (!ALLOWED_STATUSES.includes(project.status)) {
    throw new Error('The project has an unsupported status.');
  }

  // Existing projects may contain files created before the
  // current generation limit. Validate their files without
  // applying the new-project file-count restriction.
  const fileValidation = validateProjectFiles(project.files, {
    enforceFileCountLimit: false,
  });

  if (!fileValidation.valid) {
    throw new Error(fileValidation.errors.join(' '));
  }

  return {
    ...project,
    files: project.files.map(normalizeFile),
  };
}

function validateProjectSummary(
  project: ProjectSummary,
): ProjectSummary {
  if (!project || typeof project !== 'object') {
    throw new Error('The server returned an invalid project summary.');
  }

  if (typeof project.id !== 'string' || !project.id.trim()) {
    throw new Error('The project summary is missing its unique identifier.');
  }

  if (
    typeof project.title !== 'string' ||
    project.title.trim().length < 2 ||
    project.title.length > 100
  ) {
    throw new Error('The project summary has an invalid title.');
  }

  if (
    typeof project.description !== 'string' ||
    project.description.trim().length < 10 ||
    project.description.length > MAX_DESCRIPTION_LENGTH
  ) {
    throw new Error('The project summary has an invalid description.');
  }

  if (typeof project.stack !== 'string' || !project.stack.trim()) {
    throw new Error('The project summary is missing its technology stack.');
  }

  if (!ALLOWED_STATUSES.includes(project.status)) {
    throw new Error('The project summary has an unsupported status.');
  }

  if (
    !Number.isInteger(project.fileCount) ||
    project.fileCount < 0
  ) {
    throw new Error('The project summary has an invalid file count.');
  }

  return project;
}

function validateCreateInput(
  input: CreateProjectInput,
): ProjectPlanRequest {
  if (!input || typeof input !== 'object') {
    throw new Error('A valid project request is required.');
  }

  if (
    input.requirements !== undefined &&
    (!Array.isArray(input.requirements) ||
      input.requirements.some((item) => typeof item !== 'string'))
  ) {
    throw new Error('Project requirements must be a list of text entries.');
  }

  if (
    input.constraints !== undefined &&
    (!Array.isArray(input.constraints) ||
      input.constraints.some((item) => typeof item !== 'string'))
  ) {
    throw new Error('Project constraints must be a list of text entries.');
  }

  const title = normalizeText(input.title);
  const description = normalizeText(input.description);
  const stack = normalizeText(input.stack);

  if (title.length < 2 || title.length > 100) {
    throw new Error('Project titles must contain 2–100 characters.');
  }

  if (
    description.length < 10 ||
    description.length > MAX_DESCRIPTION_LENGTH
  ) {
    throw new Error(
      'Project descriptions must contain 10–20,000 characters.',
    );
  }

  if (!stack || stack.length > 300) {
    throw new Error('Enter a valid technology stack.');
  }

  const maxFiles = input.maxFiles ?? MAX_PROJECT_FILES;

  if (
    !Number.isInteger(maxFiles) ||
    maxFiles < 1 ||
    maxFiles > MAX_PROJECT_FILES
  ) {
    throw new Error(
      `The maximum file count must be between 1 and ${MAX_PROJECT_FILES}.`,
    );
  }

  const requirements = input.requirements
    ?.map(normalizeText)
    .filter(Boolean);

  const constraints = input.constraints
    ?.map(normalizeText)
    .filter(Boolean);

  if (requirements?.some((item) => item.length > 2_000)) {
    throw new Error('Individual requirements cannot exceed 2,000 characters.');
  }

  if (constraints?.some((item) => item.length > 2_000)) {
    throw new Error('Individual constraints cannot exceed 2,000 characters.');
  }

  return {
    title,
    description,
    stack,
    requirements,
    constraints,
    maxFiles,
  };
}

/**
 * Generate a project plan using the authenticated FastAPI backend.
 */
export async function createProjectPlan(
  input: CreateProjectInput,
): Promise<ProjectPlanResponse> {
  const payload = validateCreateInput(input);

  const response = await api.createProjectPlan(payload);

  if (!response || !response.project) {
    throw new Error('The AI service returned an incomplete project plan.');
  }

  const project = validateProject(response.project);

  if (project.files.length > payload.maxFiles!) {
    throw new Error(
      `The AI generated ${project.files.length} files, exceeding your requested limit of ${payload.maxFiles}.`,
    );
  }

  return {
    ...response,
    project,
  };
}

/**
 * Retrieve all projects belonging to the authenticated user.
 */
export async function getProjects(
  options: ProjectListOptions = {},
): Promise<ProjectSummary[]> {
  const projects = await api.listProjects();

  if (!Array.isArray(projects)) {
    throw new Error('The server returned an invalid project collection.');
  }

  const validated = projects.map(validateProjectSummary);

  let filtered = validated;

  if (options.status) {
    filtered = filtered.filter(
      (project) => project.status === options.status,
    );
  }

  if (options.search?.trim()) {
    const query = options.search.trim().toLowerCase();

    filtered = filtered.filter((project) =>
      [
        project.title,
        project.description,
        project.stack,
        project.summary ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(query),
    );
  }

  return filtered.sort(
    (a, b) =>
      new Date(b.createdAt).getTime() -
      new Date(a.createdAt).getTime(),
  );
}

/**
 * Retrieve one project by its server-issued ID.
 */
export async function getProjectById(
  projectId: string,
): Promise<Project> {
  if (!projectId.trim()) {
    throw new Error('A project ID is required.');
  }

  const project = await api.getProject(projectId);

  return validateProject(project);
}

/**
 * Submit a validated project to the authenticated backend execution queue.
 *
 * The backend verifies project ownership, checks the registered device,
 * persists the queue transition and coordinates execution with the agent.
 */
export async function queueProject(
  project: Project,
): Promise<ProjectQueueResult> {
  if (!project || !project.id?.trim()) {
    throw new Error('A valid project is required.');
  }

  const allowedStatuses: ProjectStatus[] = [
    'draft',
    'failed',
    'cancelled',
  ];

  if (!allowedStatuses.includes(project.status)) {
    throw new Error(
      `This project cannot be queued while its status is "${project.status}".`,
    );
  }

  const validation = validateProjectFiles(project.files);

  if (!validation.valid) {
    throw new Error(validation.errors.join(' '));
  }

  const result = await api.enqueueProject(project.id);

  if (result.queued !== true) {
    throw new Error(
      result.message || 'The backend did not confirm project queueing.',
    );
  }

  return {
    queued: true,
    message: result.message || 'Project successfully added to the execution queue.',
  };
}

/**
 * Delete a saved project through the backend.
 *
 * Authorization and ownership checks must be enforced by the API.
 */
export async function cancelProjectJob(projectId: string): Promise<void> {
  if (!projectId.trim()) {
    throw new Error('A project ID is required.');
  }

  const result = await api.cancelProject(projectId);

  if (result.cancelled !== true) {
    throw new Error(result.message || 'The project job could not be cancelled.');
  }
}

export async function deleteProject(
  projectId: string,
): Promise<void> {
  if (!projectId.trim()) {
    throw new Error('A project ID is required.');
  }

  const result = await api.deleteProject(projectId);

  if (!result.deleted) {
    throw new Error('The project could not be deleted.');
  }
}

/**
 * Retrieve the latest saved status and progress for a project.
 */
export async function refreshProjectProgress(
  projectId: string,
): Promise<Project> {
  return getProjectById(projectId);
}

/**
 * Convert API errors into useful messages for application screens.
 */
export function getProjectErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'Your session has expired. Please sign in again.';
    }

    if (error.status === 403) {
      return 'You do not have permission to perform this project action.';
    }

    if (error.status === 404) {
      return 'The requested project could not be found.';
    }

    if (error.status === 429) {
      return 'You have reached the current usage limit. Please try again later.';
    }

    if (error.status >= 500) {
      return 'The Kims Bot server encountered an error. Please try again.';
    }

    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'An unexpected project error occurred.';
}
