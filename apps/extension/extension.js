const vscode = require("vscode");
const path = require("path");
const pathModule = path;
const os = require("os");
const fs = require("fs/promises");
const crypto = require("crypto");
const { execFile, spawn } = require("child_process");

const SECRET_KEY = "kimsbot.extensionCredential";
const DIAGNOSTIC_COLLECTION = "kimsbot";
const HANDOFF_FILE = ".kimsbot-handoff.json";
const RESULT_FILE = ".kimsbot-result.json";
let recoveryHoldNoticeShown = false;

async function activateExactJobRecoveryHold(job) {
    const jobId = String(job?.job_id || "").trim().toLowerCase();
    const projectId = String(job?.project_id || "").trim().toLowerCase();
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

    if (!uuidPattern.test(jobId) || !uuidPattern.test(projectId)) {
        throw new Error("Cannot authorize recovery: the job or project ID is invalid.");
    }

    const projectsDirectory = path.join(os.homedir(), "KimsBotProjects");
    const holdPath = path.join(projectsDirectory, ".kimsbot-recovery-hold");
    const authorizationPath = path.join(
        projectsDirectory,
        ".kimsbot-taskflow-authorization"
    );

    await fs.mkdir(projectsDirectory, { recursive: true });

    try {
        await fs.access(holdPath);
        const existing = (await fs.readFile(authorizationPath, "utf8"))
            .split(/\r?\n/)
            .map(value => value.trim().toLowerCase());

        if (existing[0] !== jobId || existing[1] !== projectId) {
            throw new Error(
                "A different recovery hold is already active. It will not be overwritten."
            );
        }

        log(`Exact-job recovery hold already active: ${jobId}.`);
        return;
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }

    const temporaryAuthorization = `${authorizationPath}.tmp-${Date.now()}`;
    await fs.writeFile(
        temporaryAuthorization,
        `${jobId}\n${projectId}\n`,
        { encoding: "utf8", flag: "wx" }
    );

    await fs.rename(temporaryAuthorization, authorizationPath);
    await fs.writeFile(
        holdPath,
        `Authorized editor-buffer recovery\n${new Date().toISOString()}\n`,
        { encoding: "utf8", flag: "wx" }
    );

    log(
        `EXACT-JOB RECOVERY HOLD ACTIVATED: job=${jobId} project=${projectId}. ` +
        "Unrelated project claims are blocked."
    );
}

async function getTaskflowAuthorization() {
    const authorizationPath = path.join(
        os.homedir(),
        "KimsBotProjects",
        ".kimsbot-taskflow-authorization"
    );

    try {
        const lines = (await fs.readFile(authorizationPath, "utf8")).split(/\r?\n/);
        const jobId = (lines[0] || "").trim().toLowerCase();
        const projectId = (lines[1] || "").trim().toLowerCase();
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

        if (!uuidPattern.test(jobId) || !uuidPattern.test(projectId)) {
            return null;
        }

        return { job_id: jobId, project_id: projectId };
    } catch (error) {
        if (error.code !== "ENOENT") {
            log(`Could not read TaskFlow authorization; failing closed: ${error.message}`);
        }
        return null;
    }
}

async function isRecoveryHoldActive(job = null) {
    const holdPath = path.join(
        os.homedir(),
        "KimsBotProjects",
        ".kimsbot-recovery-hold"
    );

    try {
        await fs.access(holdPath);
    } catch (error) {
        if (error.code === "ENOENT") return false;
        log(`Could not verify the recovery hold marker; failing closed: ${error.message}`);
        return true;
    }

    const authorization = await getTaskflowAuthorization();
    if (!authorization) return true;
    if (!job) return true;

    return (
        String(job.job_id || "").toLowerCase() !== authorization.job_id ||
        String(job.project_id || "").toLowerCase() !== authorization.project_id
    );
}

async function releaseExactJobRecoveryHold(expectedAuthorization) {
    const projectsDirectory = path.join(os.homedir(), "KimsBotProjects");
    const holdPath = path.join(projectsDirectory, ".kimsbot-recovery-hold");
    const authorizationPath = path.join(
        projectsDirectory,
        ".kimsbot-taskflow-authorization"
    );

    // Never release a hold that has been replaced by another job.
    const current = await getTaskflowAuthorization();

    if (
        !current ||
        current.job_id !== expectedAuthorization.job_id ||
        current.project_id !== expectedAuthorization.project_id
    ) {
        log("Recovery hold release skipped: authorization changed.");
        return false;
    }

    // Remove the hold first. An orphaned authorization file is harmless
    // without the hold marker; the reverse would keep generation blocked.
    await fs.unlink(holdPath).catch(error => {
        if (error.code !== "ENOENT") throw error;
    });

    await fs.unlink(authorizationPath).catch(error => {
        if (error.code !== "ENOENT") {
            log(`Recovery authorization cleanup warning: ${error.message}`);
        }
    });

    recoveryHandoffLaunchStarted = false;
    recoveryHoldNoticeShown = false;

    log(
        `STALE RECOVERY HOLD RELEASED: no recoverable workspace exists for ` +
        `job ${expectedAuthorization.job_id}. Normal queue polling and ` +
        `autonomous project selection can resume.`
    );

    return true;
}

let polling = false;
let pollTimer = null;
let heartbeatTimer = null;
let activeJobId = null;
let pollInProgress = false;
let recoveryHandoffCheckInProgress = false;
let recoveryHandoffLaunchStarted = false;
let output;
let statusBar;
let diagnosticCollection;
let cleanupInProgress = false;
let cleanupAttempt = 0;
let keepAwakeProcess = null;
let eventRevision = 0;

const EXECUTION_STATES = Object.freeze({
    IDLE: "IDLE",
    THINKING: "THINKING",
    PREPARING: "PREPARING",
    WRITING: "WRITING",
    REVIEW: "REVIEW",
    DIAGNOSTICS: "DIAGNOSTICS",
    CORRECTING: "CORRECTING",
    VERIFYING: "VERIFYING",
    REPORTING: "REPORTING",
    OPENING: "OPENING",
    COMPLETED: "COMPLETED",
    FAILED: "FAILED",
    CANCELLED: "CANCELLED",
    STALE: "STALE"
});

const EXECUTION_TRANSITIONS = Object.freeze({
    // A job can become stale or cancelled while its cloud status is
    // being checked, before the THINKING state has been entered.
    IDLE: ["THINKING", "FAILED", "CANCELLED", "STALE"],
    COMPLETED: ["THINKING"],
    FAILED: ["THINKING"],
    CANCELLED: ["THINKING"],
    STALE: ["THINKING"],
    THINKING: ["PREPARING", "FAILED", "CANCELLED", "STALE"],
    PREPARING: ["WRITING", "FAILED", "CANCELLED", "STALE"],
    WRITING: ["REVIEW", "FAILED", "CANCELLED", "STALE"],
    REVIEW: ["DIAGNOSTICS", "VERIFYING", "FAILED", "CANCELLED", "STALE"],
    DIAGNOSTICS: ["CORRECTING", "VERIFYING", "FAILED", "CANCELLED", "STALE"],
    CORRECTING: ["REVIEW", "FAILED", "CANCELLED", "STALE"],
    VERIFYING: ["REPORTING", "FAILED", "CANCELLED", "STALE"],
    REPORTING: ["OPENING", "COMPLETED", "FAILED", "CANCELLED", "STALE"],
    OPENING: ["COMPLETED", "FAILED", "CANCELLED", "STALE"],
});

let executionState = EXECUTION_STATES.IDLE;
let executionStateChangedAt = new Date().toISOString();

function transitionExecutionState(nextState, details = "") {
    if (!Object.values(EXECUTION_STATES).includes(nextState)) {
        throw new Error(`Unknown execution state: ${nextState}`);
    }

    if (nextState === executionState) return;

    const allowed = EXECUTION_TRANSITIONS[executionState] || [];

    if (!allowed.includes(nextState)) {
        throw new Error(
            `Invalid execution transition: ${executionState} -> ${nextState}`
        );
    }

    const previousState = executionState;
    executionState = nextState;
    executionStateChangedAt = new Date().toISOString();

    log(
        `[EXECUTION STATE] ${previousState} -> ${nextState}` +
        (details ? ` | ${details}` : "")
    );
}

function getInteractionMode() {
    const configured = vscode.workspace
        .getConfiguration("kimsbot")
        .get("interactionMode", "autonomous");

    return ["assisted", "controlled", "autonomous"].includes(configured)
        ? configured
        : "autonomous";
}


function acquireKeepAwake() {
    if (process.platform !== "win32" || keepAwakeProcess) {
        return;
    }

    // Prevent Windows system sleep, but deliberately allow the display
    // to turn off. The OS releases this state when the helper exits.
    const script = String.raw`
$source = @'
using System;
using System.Runtime.InteropServices;

public static class KimsBotExecutionPower
{
    private const uint ES_CONTINUOUS = 0x80000000;
    private const uint ES_SYSTEM_REQUIRED = 0x00000001;

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint SetThreadExecutionState(uint flags);

    public static void Hold()
    {
        uint result = SetThreadExecutionState(
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED
        );

        if (result == 0)
        {
            Environment.Exit(2);
        }

        Console.ReadLine();
        SetThreadExecutionState(ES_CONTINUOUS);
    }
}
'@

Add-Type -TypeDefinition $source
[KimsBotExecutionPower]::Hold()
`;

    try {
        const child = spawn(
            "powershell.exe",
            ["-NoProfile", "-Command", script],
            {
                windowsHide: true,
                stdio: ["pipe", "ignore", "ignore"]
            }
        );

        keepAwakeProcess = child;

        child.once("error", error => {
            if (keepAwakeProcess === child) {
                keepAwakeProcess = null;
            }
            log(`Windows keep-awake helper could not start: ${error.message}`);
        });

        child.once("exit", code => {
            if (keepAwakeProcess === child) {
                keepAwakeProcess = null;
            }
            if (code && code !== 0) {
                log(`Windows keep-awake helper exited with code ${code}.`);
            }
        });

        log("Windows system sleep prevention enabled; display sleep remains allowed.");
    } catch (error) {
        keepAwakeProcess = null;
        log(`Could not enable Windows sleep prevention: ${error.message}`);
    }
}

function releaseKeepAwake() {
    const child = keepAwakeProcess;
    if (!child) return;

    keepAwakeProcess = null;

    try {
        if (child.stdin && !child.stdin.destroyed) {
            child.stdin.end("\n");
        }

        // Do not leave the helper behind if its input pipe fails.
        const fallback = setTimeout(() => {
            try {
                if (child.exitCode === null && !child.killed) {
                    child.kill();
                }
            } catch {
                // The process may already have exited.
            }
        }, 2000);

        fallback.unref?.();
    } catch {
        try {
            child.kill();
        } catch {
            // The process may already have exited.
        }
    }

    log("Windows keep-awake request released.");
}

function getExecutionPacing() {
    const config = vscode.workspace.getConfiguration("kimsbot");

    const profiles = {
        slow: {
            fileWritePauseMs: 180,
            typingDelayScale: 1.5
        },
        balanced: {
            fileWritePauseMs: 500,
            typingDelayScale: 1.5
        },
        fast: {
            fileWritePauseMs: 0,
            typingDelayScale: 0.65
        }
    };

    const configured = config.get("executionPacing", "balanced");
    const selected = Object.prototype.hasOwnProperty.call(profiles, configured)
        ? configured
        : "balanced";
    const profile = profiles[selected];

    const configuredThinkingPause = Number(
        config.get("thinkingPauseMs", 1000)
    );

    return {
        profile: selected,
        typingDelayScale: profile.typingDelayScale,
        thinkingPauseMs: Number.isFinite(configuredThinkingPause)
            ? Math.max(0, Math.min(10000, configuredThinkingPause))
            : 1000,
        fileWritePauseMs: profile.fileWritePauseMs
    };
}

async function waitForExecutionPause(durationMs, cancellationToken) {
    const duration = Math.max(0, Number(durationMs) || 0);
    const interval = 100;
    let elapsed = 0;

    while (elapsed < duration) {
        if (cancellationToken?.isCancellationRequested) {
            throw new Error("Execution cancelled by the user.");
        }

        const remaining = Math.min(interval, duration - elapsed);
        await new Promise(resolve => setTimeout(resolve, remaining));
        elapsed += remaining;
    }

    if (cancellationToken?.isCancellationRequested) {
        throw new Error("Execution cancelled by the user.");
    }
}

function agentUrl() {
    const configured = vscode.workspace
        .getConfiguration("kimsbot")
        .get("localAgentUrl", "http://127.0.0.1:8765");

    return String(configured).replace(/\/+$/, "");
}

function pollInterval() {
    return vscode.workspace
        .getConfiguration("kimsbot")
        .get("pollIntervalMs", 2000);
}

async function credential(context) {
    return context.secrets.get(SECRET_KEY);
}

async function request(context, route, options = {}) {
    const token = await credential(context);

    if (!token) {
        throw new Error("Kims Bot is not connected. Run Kims Bot: Connect Local Agent.");
    }

    const response = await fetch(`${agentUrl()}${route}`, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
            ...(options.headers || {})
        }
    });

    const body = await response.text();
    let parsed = {};

    try {
        parsed = body ? JSON.parse(body) : {};
    } catch {
        throw new Error("The local agent returned an invalid response.");
    }

    if (!response.ok) {
        const error = new Error(
            parsed.detail || `Local agent request failed (${response.status}).`
        );
        error.status = response.status;
        error.route = route;
        throw error;
    }

    return parsed;
}

async function reportCompletionWithRetry(
    context,
    jobId,
    result,
    cancellationToken
) {
    const retryDelays = [500, 1500, 3000];
    const body = JSON.stringify({
        job_id: jobId,
        result
    });

    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
        throwIfJobCancelled(cancellationToken);

        try {
            await request(context, "/extension/done", {
                method: "POST",
                body
            });

            return true;
        } catch (error) {
            throwIfJobCancelled(cancellationToken);

            const status = Number.isInteger(error.status)
                ? error.status
                : null;

            const retryable =
                status === null ||
                status === 408 ||
                status === 425 ||
                status === 429 ||
                status >= 500;

            if (!retryable) {
                throw error;
            }

            if (attempt === retryDelays.length) {
                log(
                    `Final completion reporting failed after ` +
                    `${attempt + 1} attempts. The project workspace ` +
                    `will be preserved. Last error: ${error.message}`
                );
                throw error;
            }

            log(
                `Temporary completion-reporting failure` +
                (status === null ? "" : ` (HTTP ${status})`) +
                `. Retrying (${attempt + 1}/${retryDelays.length})...`
            );

            await waitForExecutionPause(
                retryDelays[attempt],
                cancellationToken
            );
        }
    }

    throw new Error("Final completion reporting did not finish.");
}

async function requestWithRetry(
    context,
    route,
    options,
    label,
    cancellationToken
) {
    const delays = [500, 1500, 3000];

    for (let attempt = 0; ; attempt += 1) {
        throwIfJobCancelled(cancellationToken);

        try {
            return await request(context, route, options);
        } catch (error) {
            const status = Number(error.status);
            const retryable =
                !Number.isFinite(status) ||
                status === 408 ||
                status === 425 ||
                status === 429 ||
                status >= 500;

            if (!retryable || attempt >= delays.length) {
                throw error;
            }

            log(
                `${label} temporarily failed` +
                (Number.isFinite(status) ? ` (HTTP ${status})` : "") +
                `. Retrying attempt ${attempt + 2}/4.`
            );

            await waitForExecutionPause(delays[attempt], cancellationToken);
        }
    }
}

async function reportProgressWithRetry(
    context,
    jobId,
    progress,
    cancellationToken
) {
    const retryDelays = [500, 1500, 3000];

    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
        throwIfJobCancelled(cancellationToken);

        try {
            await request(context, "/extension/progress", {
                method: "POST",
                body: JSON.stringify({
                    job_id: jobId,
                    progress
                })
            });

            return true;
        } catch (error) {
            throwIfJobCancelled(cancellationToken);

            const status = Number.isInteger(error.status)
                ? error.status
                : null;

            // Network failures and server-side failures are temporary.
            // Authentication, stale-job and validation errors are not.
            const retryable =
                status === null ||
                status === 408 ||
                status === 425 ||
                status === 429 ||
                status >= 500;

            if (!retryable) {
                throw error;
            }

            if (attempt === retryDelays.length) {
                log(
                    `Progress reporting could not be restored after ` +
                    `${attempt + 1} attempts. Continuing with locally ` +
                    `verified files. Final cloud completion is still required. ` +
                    `Last error: ${error.message}`
                );
                return false;
            }

            log(
                `Temporary progress-reporting failure` +
                (status === null ? "" : ` (HTTP ${status})`) +
                `. Retrying (${attempt + 1}/${retryDelays.length})...`
            );

            await waitForExecutionPause(
                retryDelays[attempt],
                cancellationToken
            );
        }
    }

    return false;
}


function startHeartbeat(context) {
    if (heartbeatTimer) return;

    const send = async () => {
        try {
            await request(context, "/extension/heartbeat", {
                method: "POST",
                body: JSON.stringify({})
            });
        } catch (error) {
            log("Extension heartbeat failed; the local agent may be unavailable.");
        }
    };

    send();
    heartbeatTimer = setInterval(send, 30000);
}

function stopHeartbeat() {
    if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
    }
}

function log(message) {
    if (output) {
        output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
    }
}

function setStatus(text, tooltip) {
    if (!statusBar) return;
    statusBar.text = text;
    statusBar.tooltip = tooltip;
}

async function connect(context) {
    // Automatically obtain a short-lived bootstrap code from the loopback agent.
    const bootstrapResponse = await fetch(`${agentUrl()}/extension/bootstrap`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({})
    });

    const bootstrapBody = await bootstrapResponse.json().catch(() => ({}));

    if (!bootstrapResponse.ok || !bootstrapBody.code) {
        throw new Error(
            bootstrapBody.detail || "Could not obtain automatic local registration."
        );
    }

    // Exchange the temporary code for the extension's secure credential.
    const response = await fetch(`${agentUrl()}/extension/register`, {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({code: bootstrapBody.code})
    });

    const body = await response.json().catch(() => ({}));

    if (!response.ok || !body.credential) {
        throw new Error(
            body.detail || "Registration failed. Generate a fresh one-time code."
        );
    }

    await context.secrets.store(SECRET_KEY, body.credential);

    const health = await request(context, "/extension/health");

    if (!health.authenticated) {
        await context.secrets.delete(SECRET_KEY);
        throw new Error("The local agent did not authenticate the extension.");
    }

    log("Extension securely registered with the local agent.");
    setStatus("$(plug) Kims Bot", "Connected to the Kims Bot local agent.");
    vscode.window.showInformationMessage("Kims Bot connected securely.");
    startHeartbeat(context);
    startPolling(context);
}

async function disconnect(context) {
    stopPolling();
    stopHeartbeat();
    await context.secrets.delete(SECRET_KEY);
    setStatus("$(debug-disconnect) Kims Bot", "Extension disconnected.");
    log("Extension credential removed from VS Code SecretStorage.");
    vscode.window.showInformationMessage("Kims Bot disconnected.");
}

function validateRelativePath(relativePath) {
    if (typeof relativePath !== "string" || !relativePath.trim()) {
        throw new Error("A generated file has an empty path.");
    }

    const normalized = relativePath.replace(/\\/g, "/");

    if (
        normalized.startsWith("/") ||
        normalized.includes("\0") ||
        /^[a-zA-Z]:/.test(normalized)
    ) {
        throw new Error(`Unsafe generated file path: ${relativePath}`);
    }

    const segments = normalized.split("/");

    if (
        segments.some(segment =>
            !segment || segment === "." || segment === ".."
        )
    ) {
        throw new Error(`Unsafe generated file path: ${relativePath}`);
    }

    return segments;
}


function projectsRoot() {
    const configured = vscode.workspace
        .getConfiguration("kimsbot")
        .get("projectsDirectory", "");

    return path.resolve(
        configured || path.join(os.homedir(), "KimsBotProjects")
    );
}

async function deleteProjectFolderWithRetry(folderPath) {
    const retryable = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EMFILE", "ENFILE"]);
    let lastError;

    for (let attempt = 1; attempt <= 15; attempt++) {
        try {
            await deleteProjectFolder(folderPath);
            return;
        } catch (error) {
            lastError = error;

            if (!retryable.has(error.code) || attempt === 15) {
                break;
            }

            // Transient Windows file locks are retried quietly.
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }

    throw lastError;
}


function resolveProjectTitle(job) {
    const candidates = [
        job?.project_title,
        job?.title,
        job?.project_name,
        job?.name,
        job?.project?.title,
        job?.project?.name,
        job?.metadata?.project_title,
        job?.payload?.project_title
    ];

    for (const candidate of candidates) {
        if (typeof candidate === "string" && candidate.trim()) {
            return candidate.trim();
        }
    }

    const description = [
        job?.summary,
        job?.description,
        job?.prompt,
        job?.request,
        job?.task_description,
        job?.payload?.summary,
        job?.payload?.description
    ].find(value => typeof value === "string" && value.trim());

    if (description) {
        const text = description.trim();

        const match = text.match(
            /\b(?:build|built|create|created|develop|developed|implement|implemented|generate|generated|design|designed|make|made)\s+(?:a|an|the)\s+(?:full[- ]stack\s+)?(.+?)(?=\s+(?:using|with|that|which|including|featuring)\b|[.!?]|$)/i
        );

        let title = match?.[1] || "";

        if (!title) {
            title = text
                .replace(/^(?:build|built|create|created|develop|developed|implement|implemented|generate|generated|design|designed|make|made)\s+/i, "")
                .replace(/^(?:a|an|the)\s+/i, "")
                .replace(/^(?:full[- ]stack)\s+/i, "")
                .split(/\s+(?:using|with|including|featuring)\b|[.!?]/i)[0]
                .trim();
        }

        title = title
            .replace(/^(?:a|an|the)\s+/i, "")
            .replace(/^(?:full[- ]stack)\s+/i, "")
            .replace(/\s+/g, " ")
            .trim();

        if (title) {
            return title
                .split(" ")
                .map(word => word.charAt(0).toUpperCase() + word.slice(1))
                .join(" ");
        }
    }

    return "Untitled Project";
}

function safeProjectFolderName(title) {
    const cleaned = String(title || "Generated Project")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
        .replace(/[. ]+$/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 70);

    return cleaned || "Generated Project";
}


async function createProjectFolder(jobId, projectTitle) {
    const root = projectsRoot();
    await fs.mkdir(root, { recursive: true });

    const baseName = safeProjectFolderName(projectTitle);
    let name = baseName;
    let directory = path.join(root, name);
    let suffix = 2;

    while (true) {
        try {
            await fs.mkdir(directory, { recursive: false });
            break;
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
            name = `${baseName} (${suffix++})`;
            directory = path.join(root, name);
        }
    }

    return {
        uri: vscode.Uri.file(directory),
        name,
        index: 0
    };
}


async function getActiveTypingEditor(document) {
    if (document.isClosed) {
        document = await vscode.workspace.openTextDocument(document.uri);
    }

    const matchingEditor = vscode.window.visibleTextEditors.find(
        item => item.document.uri.toString() === document.uri.toString()
    );

    if (matchingEditor) {
        return { document, editor: matchingEditor };
    }

    const editor = await vscode.window.showTextDocument(document, {
        preview: false,
        preserveFocus: false
    });

    return { document, editor };
}


async function writeGeneratedFileVisibly(
    targetPath,
    content,
    cancellationToken,
    pacing,
    testHooks = null
) {
    const normalize = value =>
        value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    const source = normalize(content);
    const delayScale = Number.isFinite(pacing?.typingDelayScale)
        ? Math.max(0.5, Math.min(2, pacing.typingDelayScale))
        : 1;

    let diskContent;

    try {
        diskContent = await fs.readFile(targetPath, "utf8");
    } catch (error) {
        if (error.code !== "ENOENT") throw error;

        try {
            const handle = await fs.open(targetPath, "wx");
            await handle.close();
            diskContent = "";
        } catch (createError) {
            if (createError.code !== "EEXIST") throw createError;
            diskContent = await fs.readFile(targetPath, "utf8");
        }
    }

    diskContent = normalize(diskContent);

    if (!source.startsWith(diskContent)) {
        throw new Error(
            `Refusing to overwrite different existing file contents: ${targetPath}`
        );
    }

    if (diskContent === source) {
        return "already-present";
    }

    let document = await vscode.workspace.openTextDocument(
        vscode.Uri.file(targetPath)
    );

    let editor;
    ({ document, editor } = await getActiveTypingEditor(document));

    const targetUri = vscode.Uri.file(targetPath).toString();
    let expectedOwnInsertion = null;
    let expectedDocumentVersion = document.version;
    let externalChangeCount = 0;
    const externalChanges = [];

    function armOwnedInsertion(targetDocument, position, character) {
        const ownership = {
            version: targetDocument.version + 1,
            line: position.line,
            character: position.character,
            text: character,
            observed: false
        };
        expectedOwnInsertion = ownership;
        return ownership;
    }

    function isSingleWhitespaceInsertion(base, actual, maximum = 4) {
        const insertedLength = actual.length - base.length;

        if (insertedLength < 1 || insertedLength > maximum) {
            return false;
        }

        for (let position = 0; position <= base.length; position += 1) {
            const inserted = actual.slice(position, position + insertedLength);

            if (
                !/^[ \\t]+$/.test(inserted) ||
                actual.slice(0, position) !== base.slice(0, position) ||
                actual.slice(position + insertedLength) !== base.slice(position)
            ) {
                continue;
            }

            return true;
        }

        return false;
    }

    const documentChangeListener =
        vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document.uri.toString() !== targetUri) return;

            const ownership = expectedOwnInsertion;
            const changes = event.contentChanges;

            // VS Code can emit document events with no text changes.
            // Such events must not consume the pending insertion ownership.
            if (changes.length === 0) return;

            const currentText = normalize(event.document.getText());

            const isOwnedInsertion = Boolean(
                ownership &&
                event.document.version >= ownership.version &&
                changes.length === 1 &&
                changes[0].rangeLength === 0 &&
                changes[0].range.start.line === ownership.line &&
                changes[0].range.start.character === ownership.character &&
                changes[0].text === ownership.text
            );

            // Accept editor operations only when the complete resulting
            // buffer is verifiably an exact prefix of the generated source.
            const isSafeSourcePrefixChange =
                currentText.length > 0 && source.startsWith(currentText);

            expectedOwnInsertion = null;

            if (isOwnedInsertion || isSafeSourcePrefixChange) {
                if (isOwnedInsertion) ownership.observed = true;
                expectedDocumentVersion = event.document.version;
                return;
            }

            externalChangeCount += 1;
            externalChanges.push({
                version: event.document.version,
                changeCount: changes.length,
                insertedWhitespace: changes.every(item => /^[ \\t]*$/.test(item.text)),
                changes: changes.map(item => ({
                    startLine: item.range.start.line,
                    startCharacter: item.range.start.character,
                    endLine: item.range.end.line,
                    endCharacter: item.range.end.character,
                    replacedLength: item.rangeLength,
                    insertedLength: item.text.length
                }))
            });

            if (externalChanges.length > 8) externalChanges.shift();
        });

    try {
    let offset = diskContent.length;
    let typedCharacters = 0;
    let nextThinkingPause = 45 + Math.floor(Math.random() * 36);

    function characterDelay(character) {
        let delay;

        if (character === "\n") {
            delay = 110 + Math.random() * 50;
        } else if (character === "\t") {
            delay = 60 + Math.random() * 40;
        } else if (character === " ") {
            delay = 50 + Math.random() * 40;
        } else if (/[.,;:!?]/.test(character)) {
            delay = 120 + Math.random() * 80;
        } else if (/[\[\]{}()]/.test(character)) {
            delay = 70 + Math.random() * 50;
        } else if (/[A-Z]/.test(character)) {
            delay = 80 + Math.random() * 60;
        } else {
            delay = 80 + Math.random() * 60;
        }

        return Math.round(delay * delayScale);
    }

    async function saveAndVerifyLine() {
        throwIfJobCancelled(cancellationToken);

        if (normalize(document.getText()) !== source.slice(0, offset)) {
            throw new Error(
                `Editor content verification failed while typing: ${targetPath}`
            );
        }

        const saved = await document.save();

        if (!saved) {
            throw new Error(
                `VS Code failed to save a completed line: ${targetPath}`
            );
        }

        const savedContent = normalize(
            await fs.readFile(targetPath, "utf8")
        );

        if (savedContent !== source.slice(0, offset)) {
            throw new Error(
                `Disk verification failed after line save: ${targetPath}`
            );
        }

        const cursor = document.positionAt(document.getText().length);
        editor.selection = new vscode.Selection(cursor, cursor);
        editor.revealRange(
            new vscode.Range(cursor, cursor),
            vscode.TextEditorRevealType.AtBottom
        );
    }

    while (offset < source.length) {
        throwIfJobCancelled(cancellationToken);

        if (document.isClosed) {
            document = await vscode.workspace.openTextDocument(
                vscode.Uri.file(targetPath)
            );
            ({ document, editor } = await getActiveTypingEditor(document));
        }

        const before = normalize(document.getText());

        if (before !== source.slice(0, offset)) {

            // Reconcile editor-generated characters only when the complete
            // buffer is an exact prefix of the generated source. This handles
            // matching automatic indentation without accepting arbitrary edits.
            if (before.length > offset && source.startsWith(before)) {
                const verifiedDiskContent = normalize(
                    await fs.readFile(targetPath, "utf8")
                );

                if (
                    !source.startsWith(verifiedDiskContent) ||
                    !before.startsWith(verifiedDiskContent)
                ) {
                    throw new Error(
                        `Writer prefix reconciliation failed safely: ${targetPath}`
                    );
                }

                offset = before.length;
                expectedDocumentVersion = document.version;

                log(
                    `[WRITER PREFIX RECONCILIATION] ${path.basename(targetPath)} ` +
                    JSON.stringify({
                        reconciledOffset: offset,
                        documentVersion: document.version,
                        diskPrefixVerified: true
                    })
                );

                continue;
            }

            // Record synchronization evidence before deciding whether
            // recovery is safe. Never log source text or overwrite dirty edits.
            const verifiedDiskContent = normalize(
                await fs.readFile(targetPath, "utf8")
            );

            let firstMismatchOffset = 0;
            const expectedBuffer = source.slice(0, offset);

            while (
                firstMismatchOffset < before.length &&
                firstMismatchOffset < expectedBuffer.length &&
                before[firstMismatchOffset] === expectedBuffer[firstMismatchOffset]
            ) {
                firstMismatchOffset += 1;
            }

            const syncDiagnostic = {
                file: path.basename(targetPath),
                expectedOffset: offset,
                expectedDocumentVersion,
                actualDocumentVersion: document.version,
                bufferLength: before.length,
                diskLength: verifiedDiskContent.length,
                expectedPrefixMatches: before === expectedBuffer,
                diskIsGeneratedPrefix: source.startsWith(verifiedDiskContent),
                documentDirty: document.isDirty,
                firstMismatchOffset,
                expectedCharacterCode:
                    expectedBuffer.codePointAt(firstMismatchOffset) ?? null,
                actualCharacterCode:
                    before.codePointAt(firstMismatchOffset) ?? null,
                externalChangeCount,
                recentExternalChanges: externalChanges
            };

            const diagnosticLine =
                `[WRITER SYNC DIAGNOSTIC] ${JSON.stringify(syncDiagnostic)}`;

            try {
                await fs.appendFile(
                    path.join(os.tmpdir(), "kimsbot-writer-diagnostics.log"),
                    `${new Date().toISOString()} ${diagnosticLine}\n`,
                    "utf8"
                );
            } catch (diagnosticError) {
                log(
                    `[WRITER DIAGNOSTIC PERSISTENCE FAILED] ${
                        diagnosticError.message || diagnosticError
                    }`
                );
            }

            log(diagnosticLine);

            // Recover only a tiny, whitespace-only insertion made by the
            // editor while typing. The verified disk prefix remains the
            // source of truth; all other dirty edits are preserved.
            const change = externalChanges[0];
            const changeDetail = change?.changes?.[0];

            const safeWhitespaceRecovery = Boolean(
                document.isDirty &&
                externalChangeCount === 1 &&
                externalChanges.length === 1 &&
                change.changeCount === 1 &&
                change.changes.length === 1 &&
                change.insertedWhitespace === true &&
                changeDetail.replacedLength === 0 &&
                changeDetail.insertedLength >= 1 &&
                changeDetail.insertedLength <= 4 &&
                source.startsWith(verifiedDiskContent) &&
                isSingleWhitespaceInsertion(verifiedDiskContent, before)
            );

            if (safeWhitespaceRecovery) {
                const fullRange = new vscode.Range(
                    document.positionAt(0),
                    document.positionAt(document.getText().length)
                );

                const restored = await editor.edit(editBuilder => {
                    editBuilder.replace(fullRange, verifiedDiskContent);
                });

                if (
                    !restored ||
                    normalize(document.getText()) !== verifiedDiskContent
                ) {
                    throw new Error(
                        `Safe whitespace recovery failed: ${targetPath}`
                    );
                }

                const saved = await document.save();
                const diskAfterRecovery = normalize(
                    await fs.readFile(targetPath, "utf8")
                );

                if (!saved || diskAfterRecovery !== verifiedDiskContent) {
                    throw new Error(
                        `Whitespace recovery could not verify the saved file: ${targetPath}`
                    );
                }

                externalChangeCount = 0;
                externalChanges.length = 0;
                expectedDocumentVersion = document.version;
                offset = verifiedDiskContent.length;

                log(
                    `[WRITER WHITESPACE RECOVERY] Restored verified generated prefix: ` +
                    `${path.basename(targetPath)}`
                );

                continue;
            }

            // Preserve every dirty edit that does not meet the strict
            // whitespace-only recovery conditions above.
            if (document.isDirty) {
                throw new Error(
                    `Writer stopped to preserve unsaved editor changes: ${targetPath}`
                );
            }

            if (!source.startsWith(verifiedDiskContent)) {
                throw new Error(
                    `Writer stopped because disk contents conflict with generated source: ${targetPath}`
                );
            }

            if (before !== verifiedDiskContent) {
                const fullRange = new vscode.Range(
                    document.positionAt(0),
                    document.positionAt(document.getText().length)
                );

                const synchronized = await editor.edit(editBuilder => {
                    editBuilder.replace(fullRange, verifiedDiskContent);
                });

                if (
                    !synchronized ||
                    normalize(document.getText()) !== verifiedDiskContent
                ) {
                    throw new Error(
                        `Safe editor-buffer synchronization failed: ${targetPath}`
                    );
                }

                log(`Recovered clean editor buffer from verified disk contents: ${path.basename(targetPath)}`);
            }

            offset = verifiedDiskContent.length;
            continue;
        }

        // Read exactly one Unicode character, preserving surrogate pairs.
        const character = String.fromCodePoint(source.codePointAt(offset));
        const expectedAfter = source.slice(0, offset + character.length);
        const position = document.positionAt(document.getText().length);

        let inserted = false;
        let insertionOwnership = null;
        let insertionError = null;

        async function waitForExpectedText(expectedText, unchangedText) {
            const deadline = Date.now() + 1500;

            while (Date.now() < deadline) {
                if (document.isClosed) {
                    ({ document, editor } =
                        await getActiveTypingEditor(document));
                }

                const current = normalize(document.getText());

                if (current === expectedText) return true;
                if (current !== unchangedText) return false;

                await new Promise(resolve => setTimeout(resolve, 20));
            }

            return normalize(document.getText()) === expectedText;
        }

        try {
            insertionOwnership = armOwnedInsertion(
                document, position, character
            );

            await editor.edit(editBuilder => {
                editBuilder.insert(position, character);
            });

            inserted = await waitForExpectedText(expectedAfter, before);
        } catch (error) {
            insertionError = error;

            ({ document, editor } =
                await getActiveTypingEditor(document));

            inserted = normalize(document.getText()) === expectedAfter;
        }

        if (!inserted) {
            ({ document, editor } =
                await getActiveTypingEditor(document));

            const recovered = normalize(document.getText());

            if (recovered === expectedAfter) {
                inserted = true;
            } else if (recovered === before) {
                const retryPosition = document.positionAt(
                    document.getText().length
                );

                insertionOwnership = armOwnedInsertion(
                    document, retryPosition, character
                );

                try {
                    await editor.edit(editBuilder => {
                        editBuilder.insert(retryPosition, character);
                    });

                    inserted = await waitForExpectedText(
                        expectedAfter, before
                    );
                } catch (retryError) {
                    insertionError = retryError;
                    inserted =
                        normalize(document.getText()) === expectedAfter;
                }
            }
        }

        const actualAfterInsertion = normalize(document.getText());
        const isVerifiedSourcePrefix =
            actualAfterInsertion.length >= expectedAfter.length &&
            source.startsWith(actualAfterInsertion);

        // A matching editor-generated suffix is already part of the exact
        // source. Account for it rather than typing those characters twice.
        if (!inserted && isVerifiedSourcePrefix) {
            inserted = true;
        }

        if (!inserted || !isVerifiedSourcePrefix) {
            log(
                `[WRITER INSERTION DIAGNOSTIC] ${path.basename(targetPath)} ` +
                JSON.stringify({
                    expectedOffset: offset,
                    expectedDocumentVersion,
                    actualDocumentVersion: document.version,
                    expectedLength: expectedAfter.length,
                    actualLength: actualAfterInsertion.length,
                    actualIsGeneratedPrefix: source.startsWith(actualAfterInsertion),
                    documentDirty: document.isDirty,
                    externalChangeCount,
                    recentExternalChanges: externalChanges,
                    insertionError: insertionError
                        ? String(insertionError.message || insertionError)
                        : null
                })
            );

            throw new Error(
                `Progressive character insertion verification failed: ${targetPath}`
            );
        }

        expectedOwnInsertion = null;
        expectedDocumentVersion = document.version;
        offset = actualAfterInsertion.length;
        typedCharacters += 1;

        // Save each completed line while retaining character-level typing.
        if (character === "\n") {
            await saveAndVerifyLine();
        }

        // Test-only simulation of an editor inserting matching indentation.
        // Production calls do not supply this hook.
        if (
            typedCharacters === 1 &&
            typeof testHooks?.afterFirstCharacter === "function"
        ) {
            await testHooks.afterFirstCharacter({
                document,
                editor,
                offset,
                source
            });
        }

        // Natural variable delays between individual characters.
        await waitForExecutionPause(
            characterDelay(character),
            cancellationToken
        );

        // Occasional short pauses imitate natural coding/thinking rhythms.
        if (typedCharacters >= nextThinkingPause) {
            await waitForExecutionPause(
                Math.round((180 + Math.random() * 320) * delayScale),
                cancellationToken
            );

            nextThinkingPause = typedCharacters +
                45 + Math.floor(Math.random() * 36);
        }
    }

    await saveAndVerifyLine();
    throwIfJobCancelled(cancellationToken);

    const finalDocument = normalize(document.getText());
    const finalDisk = normalize(await fs.readFile(targetPath, "utf8"));

    if (finalDocument !== source || finalDisk !== source) {
        throw new Error(
            `Final file verification failed: ${targetPath}`
        );
    }

    return "written";
    } finally {
        documentChangeListener.dispose();
    }
}

function normalizeGeneratedFileContent(filePath, content) {
    const extension = pathModule.extname(filePath).toLowerCase();

    // Structured JSON configuration must be readable and consistently indented.
    if (extension === ".json") {
        try {
            return `${JSON.stringify(JSON.parse(content), null, 2)}\n`;
        } catch {
            throw new Error(
                `Generated JSON file is invalid and cannot be saved: ${filePath}`
            );
        }
    }

    return content;
}




async function runWriterSelfTest() {
    const testDirectory = await fs.mkdtemp(
        path.join(os.tmpdir(), "kimsbot-writer-selftest-")
    );

    const normalize = value =>
        value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    const testFiles = [];
    let passed = false;

    async function createTestFile(name) {
        const targetPath = path.join(testDirectory, name);
        await fs.writeFile(targetPath, "", { flag: "wx" });
        const targetUri = vscode.Uri.file(targetPath).toString();
        testFiles.push({ targetPath, targetUri });
        return targetPath;
    }

    function findTestDocument(targetUri) {
        return vscode.workspace.textDocuments.find(
            item => item.uri.toString() === targetUri
        );
    }

    try {
        // Case 1: ordinary progressive typing, Unicode, and disk verification.
        const expected =
            "Kims Bot progressive writer self-test\n" +
            "ASCII: const value = 42;\n" +
            "Unicode: café — 東京 — 🚀\n" +
            "Symbols: {}[]()!?;:\n" +
            "Final line without newline";

        const baselinePath = await createTestFile("writer-baseline.txt");

        const baselineResult = await writeGeneratedFileVisibly(
            baselinePath,
            expected,
            { isCancellationRequested: false },
            { typingDelayScale: 0.5 }
        );

        const baseline = findTestDocument(
            vscode.Uri.file(baselinePath).toString()
        );
        const baselineBuffer = baseline
            ? normalize(baseline.getText())
            : null;
        const baselineDisk = normalize(
            await fs.readFile(baselinePath, "utf8")
        );

        if (
            baselineResult !== "written" ||
            baselineBuffer !== expected ||
            baselineDisk !== expected
        ) {
            throw new Error(
                "[baseline] " +
                JSON.stringify({
                    result: baselineResult,
                    bufferMatches: baselineBuffer === expected,
                    diskMatches: baselineDisk === expected
                })
            );
        }

        log(
            "[WRITER SELF-TEST] PASS baseline " +
            JSON.stringify({ characters: Array.from(expected).length })
        );

        // Case 2: simulate an editor adding indentation that exactly matches
        // the next characters in the generated source.
        const indentationExpected =
            "\n    indentation is reconciled\n    second line\n";

        const indentationPath = await createTestFile(
            "writer-indentation-reconcile.txt"
        );

        let indentationInjected = false;

        const indentationResult = await writeGeneratedFileVisibly(
            indentationPath,
            indentationExpected,
            { isCancellationRequested: false },
            { typingDelayScale: 0.5 },
            {
                afterFirstCharacter: async ({
                    document,
                    editor,
                    offset,
                    source
                }) => {
                    if (indentationInjected) {
                        throw new Error(
                            "Indentation test hook ran more than once."
                        );
                    }

                    indentationInjected = true;

                    const matchingIndentation = source.slice(
                        offset,
                        offset + 4
                    );

                    if (matchingIndentation !== "    ") {
                        throw new Error(
                            "Indentation test source does not begin with four spaces."
                        );
                    }

                    const position = document.positionAt(
                        document.getText().length
                    );

                    const editApplied = await editor.edit(builder => {
                        builder.insert(position, matchingIndentation);
                    });

                    if (!editApplied) {
                        throw new Error(
                            "Could not simulate matching editor indentation."
                        );
                    }
                }
            }
        );

        const indentationDocument = findTestDocument(
            vscode.Uri.file(indentationPath).toString()
        );
        const indentationBuffer = indentationDocument
            ? normalize(indentationDocument.getText())
            : null;
        const indentationDisk = normalize(
            await fs.readFile(indentationPath, "utf8")
        );

        if (
            !indentationInjected ||
            indentationResult !== "written" ||
            indentationBuffer !== indentationExpected ||
            indentationDisk !== indentationExpected
        ) {
            throw new Error(
                "[indentation reconciliation] " +
                JSON.stringify({
                    hookRan: indentationInjected,
                    result: indentationResult,
                    bufferMatches: indentationBuffer === indentationExpected,
                    diskMatches: indentationDisk === indentationExpected
                })
            );
        }

        log(
            "[WRITER SELF-TEST] PASS matching-indentation-reconciliation"
        );

        // Case 3: a nonmatching external edit must stop the writer and remain
        // intact. This edit is saved only inside the disposable test directory.
        const conflictExpected = "Kims Bot conflicting-edit test\n";
        const conflictPath = await createTestFile(
            "writer-conflicting-edit.txt"
        );

        let conflictInjected = false;
        let conflictError = null;

        try {
            await writeGeneratedFileVisibly(
                conflictPath,
                conflictExpected,
                { isCancellationRequested: false },
                { typingDelayScale: 0.5 },
                {
                    afterFirstCharacter: async ({ document, editor }) => {
                        conflictInjected = true;

                        const position = document.positionAt(
                            document.getText().length
                        );

                        const editApplied = await editor.edit(builder => {
                            builder.insert(position, "§");
                        });

                        if (!editApplied) {
                            throw new Error(
                                "Could not simulate the conflicting external edit."
                            );
                        }
                    }
                }
            );
        } catch (error) {
            conflictError = error;
        }

        const conflictDocument = findTestDocument(
            vscode.Uri.file(conflictPath).toString()
        );
        const preservedConflict = "K§";

        if (
            !conflictInjected ||
            !conflictError ||
            !String(conflictError.message).includes(
                "Writer stopped to preserve unsaved editor changes"
            ) ||
            !conflictDocument ||
            normalize(conflictDocument.getText()) !== preservedConflict
        ) {
            throw new Error(
                "[conflicting edit] Writer did not safely preserve the edit: " +
                JSON.stringify({
                    hookRan: conflictInjected,
                    error: conflictError
                        ? conflictError.message
                        : null,
                    documentFound: Boolean(conflictDocument),
                    bufferPreserved: Boolean(
                        conflictDocument &&
                        normalize(conflictDocument.getText()) === preservedConflict
                    )
                })
            );
        }

        // Save only this disposable test document so it can be closed safely.
        const conflictSaved = await conflictDocument.save();
        const conflictDisk = normalize(
            await fs.readFile(conflictPath, "utf8")
        );

        if (!conflictSaved || conflictDisk !== preservedConflict) {
            throw new Error(
                "[conflicting edit] The preserved test edit could not be verified on disk."
            );
        }

        log(
            "[WRITER SELF-TEST] PASS conflicting-edit-preserved " +
            JSON.stringify({ buffer: preservedConflict, diskVerified: true })
        );

        passed = true;

        log(
            "[WRITER SELF-TEST] ALL THREE CASES PASSED. " +
            "No project files were modified."
        );

        vscode.window.showInformationMessage(
            "Kims Bot writer regression tests passed: baseline typing, matching indentation, and conflicting-edit preservation."
        );
    } finally {
        // Close only documents created by this self-test.
        for (const testFile of testFiles) {
            let document = findTestDocument(testFile.targetUri);

            if (document) {
                if (document.isDirty) {
                    await document.save();
                }

                const editor = await vscode.window.showTextDocument(
                    document,
                    { preview: false, preserveFocus: false }
                );

                if (
                    editor &&
                    editor.document.uri.toString() === testFile.targetUri
                ) {
                    await vscode.commands.executeCommand(
                        "workbench.action.closeActiveEditor"
                    );
                }
            }
        }

        await new Promise(resolve => setTimeout(resolve, 150));

        const remainingDocuments = testFiles.filter(testFile =>
            vscode.workspace.textDocuments.some(
                item => item.uri.toString() === testFile.targetUri
            )
        );

        if (remainingDocuments.length === 0) {
            await fs.rm(testDirectory, { recursive: true, force: true });
            log("[WRITER SELF-TEST] Disposable test directory removed.");
        } else {
            log(
                "[WRITER SELF-TEST] Test documents remain open; " +
                "preserving their temporary directory: " + testDirectory
            );
        }

        if (!passed) {
            log(
                "[WRITER SELF-TEST] FAILED. " +
                "No project files were modified."
            );
        }
    }
}
async function writeGeneratedFileSafely(targetPath, content) {
    const normalize = value =>
        value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    const verifyExisting = async () => {
        const existing = await fs.readFile(targetPath, "utf8");
        return normalize(existing) === normalize(content);
    };

    try {
        const stat = await fs.stat(targetPath);

        if (!stat.isFile()) {
            throw new Error(`Destination is not a regular file: ${targetPath}`);
        }

        if (await verifyExisting()) {
            return "already-present";
        }

        if (stat.size !== 0) {
            throw new Error(
                `Refusing to overwrite a different non-empty file: ${targetPath}`
            );
        }

        // Complete an empty placeholder left by the previous writer.
        await fs.unlink(targetPath);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }

    const temporaryPath = pathModule.join(
        pathModule.dirname(targetPath),
        `.${pathModule.basename(targetPath)}.${crypto.randomUUID()}.kimsbot-tmp`
    );

    let handle;

    try {
        handle = await fs.open(temporaryPath, "wx");
        await handle.writeFile(content, { encoding: "utf8" });
        await handle.sync();
        await handle.close();
        handle = null;

        try {
            await fs.rename(temporaryPath, targetPath);
        } catch (error) {
            try {
                if (await verifyExisting()) return "already-present";
            } catch {}
            throw error;
        }

        if (!(await verifyExisting())) {
            throw new Error(`Written file failed read-back verification: ${targetPath}`);
        }

        return "written";
    } finally {
        if (handle) await handle.close().catch(() => {});
        await fs.unlink(temporaryPath).catch(() => {});
    }
}


async function writePlannedFiles(folder, job, context, cancellationToken) {
    const plan = job.plan;

    if (!Array.isArray(plan) || plan.length === 0) {
        throw new Error("The project contains an invalid file-generation plan.");
    }

    const written = [];
    let totalBytes = 0;
    const pacing = getExecutionPacing();

    const workspaceFolders = vscode.workspace.workspaceFolders || [];
    const alreadyAdded = workspaceFolders.some(
        item => samePath(item.uri.fsPath, folder.uri.fsPath)
    );

    if (!alreadyAdded) {
        const added = vscode.workspace.updateWorkspaceFolders(
            workspaceFolders.length,
            0,
            { uri: folder.uri, name: folder.name }
        );

        if (!added) {
            throw new Error("Could not add the generated project to the VS Code workspace.");
        }
    }

    log(`Project folder is visible in the VS Code Explorer: ${folder.name}.`);

    // Restore the cloud checkpoint before requesting any new files.
    const recoveredFiles = Array.isArray(job.files) ? job.files : [];
    const nextFileIndex = Number.isInteger(job.next_file_index)
        ? job.next_file_index
        : recoveredFiles.length;

    if (
        nextFileIndex !== recoveredFiles.length ||
        nextFileIndex < 0 ||
        nextFileIndex > plan.length
    ) {
        throw new Error("The recovered project checkpoint is inconsistent.");
    }

    for (let index = 0; index < nextFileIndex; index += 1) {
        throwIfJobCancelled(cancellationToken);

        const file = recoveredFiles[index];
        const planned = plan[index];

        if (
            !file ||
            typeof file.path !== "string" ||
            typeof file.content !== "string" ||
            file.path !== planned.path
        ) {
            throw new Error(
                `Recovered file does not match the project manifest at index ${index}.`
            );
        }

        file.content = normalizeGeneratedFileContent(file.path, file.content);

        const fileBytes = Buffer.byteLength(file.content, "utf8");
        totalBytes += fileBytes;

        if (totalBytes > 10 * 1024 * 1024) {
            throw new Error("Recovered project exceeds the 10 MB local write limit.");
        }

        const segments = validateRelativePath(file.path);
        const target = vscode.Uri.joinPath(folder.uri, ...segments);

        const rootPath = pathModule.resolve(folder.uri.fsPath);
        const targetPath = pathModule.resolve(target.fsPath);
        const relative = pathModule.relative(rootPath, targetPath);

        if (
            relative === ".." ||
            relative.startsWith(`..${pathModule.sep}`) ||
            pathModule.isAbsolute(relative)
        ) {
            throw new Error(`Recovered file destination escapes the project folder: ${file.path}`);
        }

        await fs.mkdir(pathModule.dirname(target.fsPath), { recursive: true });

        let existingContent = null;

        try {
            existingContent = await fs.readFile(target.fsPath, "utf8");
        } catch (error) {
            if (error.code !== "ENOENT") {
                throw error;
            }
        }

        const normalizeLineEndings = (content) =>
            content.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

        if (existingContent !== null) {
            if (
                normalizeLineEndings(existingContent) !==
                normalizeLineEndings(file.content)
            ) {
                throw new Error(
                    `Recovered file already exists with different contents: ${file.path}. ` +
                    "It has been preserved to avoid overwriting local changes."
                );
            }
        } else {
            await fs.writeFile(target.fsPath, file.content, {
                encoding: "utf8",
                flag: "wx"
            });
        }

        const diskContent = await fs.readFile(target.fsPath, "utf8");

        if (
            normalizeLineEndings(diskContent) !==
            normalizeLineEndings(file.content)
        ) {
            throw new Error(`Recovered file verification failed: ${file.path}`);
        }

        written.push(file.path);

        log(
            `Restored previously generated file ${index + 1}/${plan.length}: ${file.path}`
        );
    }

    job.files = recoveredFiles;
    job.next_file_index = nextFileIndex;

    if (nextFileIndex > 0) {
        log(
            `Resuming project at file ${nextFileIndex + 1}/${plan.length}; ` +
            `${nextFileIndex} generated files were recovered.`
        );
    }

    for (let index = nextFileIndex; index < plan.length; index += 1) {
        throwIfJobCancelled(cancellationToken);

        if (index > 0 && pacing.fileWritePauseMs > 0) {
            await waitForExecutionPause(
                pacing.fileWritePauseMs,
                cancellationToken
            );
        }

        const planned = plan[index];

        if (
            !planned ||
            typeof planned.path !== "string" ||
            typeof planned.purpose !== "string"
        ) {
            throw new Error(`The project plan contains an invalid entry at index ${index}.`);
        }

        transitionExecutionState(
            EXECUTION_STATES.WRITING,
            `Generating file ${index + 1}/${plan.length}: ${planned.path}`
        );

        log(
            `Requesting file ${index + 1}/${plan.length}: ${planned.path} — ${planned.purpose}`
        );

        const response = await requestWithRetry(
            context,
            "/extension/generate-file",
            {
                method: "POST",
                body: JSON.stringify({
                    job_id: job.job_id,
                    file_index: index
                })
            },
            "File generation",
            cancellationToken
        );

        throwIfJobCancelled(cancellationToken);

        const file = response.file;

        if (
            !file ||
            typeof file.path !== "string" ||
            typeof file.content !== "string" ||
            file.path !== planned.path
        ) {
            throw new Error(
                `Cloud file response does not match the planned path: ${planned.path}`
            );
        }

        file.content = normalizeGeneratedFileContent(file.path, file.content);

        const fileBytes = Buffer.byteLength(file.content, "utf8");
        totalBytes += fileBytes;

        if (totalBytes > 10 * 1024 * 1024) {
            throw new Error("Generated project exceeds the 10 MB local write limit.");
        }

        const segments = validateRelativePath(file.path);
        const target = vscode.Uri.joinPath(folder.uri, ...segments);

        const rootPath = pathModule.resolve(folder.uri.fsPath);
        const targetPath = pathModule.resolve(target.fsPath);
        const relative = pathModule.relative(rootPath, targetPath);

        if (
            relative === ".." ||
            relative.startsWith(`..${pathModule.sep}`) ||
            pathModule.isAbsolute(relative)
        ) {
            throw new Error(`File destination escapes the project folder: ${file.path}`);
        }

        await fs.mkdir(pathModule.dirname(target.fsPath), { recursive: true });

        const lines = file.content.split(/\r?\n/);
        throwIfJobCancelled(cancellationToken);

        const writeResult = await writeGeneratedFileVisibly(
            target.fsPath,
            file.content,
            cancellationToken,
            pacing
        );

        throwIfJobCancelled(cancellationToken);

        if (!["written", "already-present"].includes(writeResult)) {
            throw new Error(`Generated file was not verified: ${file.path}`);
        }

        job.files.push(file);
        job.next_file_index = index + 1;
        written.push(file.path);

        const percentage = Math.round(((index + 1) / plan.length) * 100);

        await reportProgressWithRetry(
            context,
            job.job_id,
            {
                stage: "writing",
                percentage,
                filesDone: index + 1,
                filesTotal: plan.length,
                currentFile: file.path,
                message: `Saved ${index + 1}/${plan.length}: ${file.path}`
            },
            cancellationToken
        );

        log(
            `Saved file ${index + 1}/${plan.length}: ${file.path} ` +
            `(${lines.length} lines written and verified on disk).`
        );
    }

    return written;
}


async function deleteProjectFolder(folderPath) {
    const root = path.resolve(projectsRoot());
    const resolved = path.resolve(folderPath);
    const relative = path.relative(root, resolved);
    const segments = relative.split(path.sep);

    if (
        !relative ||
        segments.length !== 1 ||
        relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
    ) {
        throw new Error(
            "Cleanup refused: only direct project folders inside KimsBotProjects may be deleted."
        );
    }

    const activeWorkspace = currentWorkspacePath();
    const activeWorkspaceRelative = activeWorkspace
        ? path.relative(resolved, activeWorkspace)
        : null;

    const activeWorkspaceIsInsideTarget =
        activeWorkspaceRelative === "" ||
        (
            activeWorkspaceRelative !== null &&
            activeWorkspaceRelative !== ".." &&
            !activeWorkspaceRelative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(activeWorkspaceRelative)
        );

    if (activeWorkspaceIsInsideTarget) {
        throw new Error(
            "Cleanup refused: the target contains the currently open VS Code workspace."
        );
    }

    await fs.rm(resolved, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 500
    });

    log(`Automatically deleted project folder: ${resolved}`);
}

function currentWorkspacePath() {
    const folders = vscode.workspace.workspaceFolders || [];
    return folders.length ? path.resolve(folders[0].uri.fsPath) : null;
}

function samePath(left, right) {
    if (!left || !right) return false;

    const a = path.resolve(left);
    const b = path.resolve(right);

    return process.platform === "win32"
        ? a.toLowerCase() === b.toLowerCase()
        : a === b;
}


function isGeneratedProjectWorkspace() {
    const workspace = currentWorkspacePath();
    if (!workspace) return false;

    const root = path.resolve(os.homedir(), "KimsBotProjects");
    const relative = path.relative(root, workspace);
    const segments = relative.split(path.sep);

    return (
        relative !== "" &&
        segments.length === 1 &&
        relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
    );
}


async function deletePreviousProjectFoldersBeforeNewProject(context, nextFolderPath = null) {
    const root = path.resolve(projectsRoot());
    await fs.mkdir(root, { recursive: true });

    const entries = await fs.readdir(root, { withFileTypes: true });
    const targets = entries
        .filter(entry => entry.isDirectory())
        .map(entry => path.resolve(root, entry.name))
        .filter(target => !nextFolderPath || !samePath(target, nextFolderPath));

    log(`PRE-START CLEANUP: ${targets.length} previous project folder(s) found.`);

    for (const target of targets) {
        const record = { path: target, name: path.basename(target) };

        log(`PRE-START CLEANUP: closing previous project ${record.name}.`);

        const closed = await ensureGeneratedProjectWindowClosed(record);
        if (!closed) {
            throw new Error(
                `New project blocked: previous project window could not be closed: ${record.name}.`
            );
        }

        await deleteProjectFolderWithRetry(target);

        try {
            await fs.access(target);
            throw new Error(
                `New project blocked: previous project still exists after deletion: ${record.name}.`
            );
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }

        const pending = context.globalState.get("kimsbot.pendingProjectCleanup");
        if (pending && samePath(pending.path, target)) {
            await context.globalState.update(
                "kimsbot.pendingProjectCleanup",
                undefined
            );
        }

        log(`PRE-START CLEANUP VERIFIED: ${record.name} deleted.`);
    }

    const remaining = await fs.readdir(root, { withFileTypes: true });
    const remainingDirectories = remaining.filter(entry => entry.isDirectory());

    if (remainingDirectories.length > 0) {
        throw new Error(
            `New project blocked: ${remainingDirectories.length} previous project folder(s) remain.`
        );
    }

    log("PRE-START CLEANUP COMPLETE: no previous project folders remain.");
}


async function finishProjectCleanup(context, record) {
    if (await isRecoveryHoldActive()) {
        log("Project deletion blocked by the recovery hold; preserving " + record.name + ".");
        return false;
    }

    if (cleanupInProgress) return;

    cleanupInProgress = true;

    try {
        log(`Verifying generated project window is closed before deleting ${record.name}.`);

        const windowClosed = await ensureGeneratedProjectWindowClosed(record);

        if (!windowClosed) {
            throw new Error(
                `Generated project window ${record.name} is still open. Folder deletion postponed.`
            );
        }

        await deleteProjectFolderWithRetry(record.path);

        const pending = context.globalState.get(
            "kimsbot.pendingProjectCleanup"
        );

        if (pending && samePath(pending.path, record.path)) {
            await context.globalState.update(
                "kimsbot.pendingProjectCleanup",
                undefined
            );
        }

        cleanupAttempt = 0;

        log(`Project ${record.name} deleted successfully.`);
        vscode.window.showInformationMessage(
            `Kims Bot deleted ${record.name}. Checking for the next project.`
        );

        setTimeout(() => {
            pollOnce(context).catch(error => {
                log(`Could not resume project polling: ${error.message}`);
            });
        }, 1000);

    } catch (error) {
        cleanupAttempt += 1;

        const delay = Math.min(
            30000,
            2000 * Math.pow(2, Math.min(cleanupAttempt - 1, 4))
        );

        if (cleanupAttempt === 1) {
            log(
                `Cleanup for ${record.name} is postponed because the project ` +
                `window or files are still in use. Automatic retry is scheduled.`
            );
        }

        setTimeout(() => {
            finishProjectCleanup(context, record).catch(retryError => {
                log(`Cleanup retry error: ${retryError.message}`);
            });
        }, delay);

    } finally {
        cleanupInProgress = false;
    }
}

function scheduleCleanupTimer(context, record) {
    const delay = Math.max(0, record.dueAt - Date.now());

    setTimeout(() => {
        finishProjectCleanup(context, record).catch(error => {
            log(`Cleanup timer error: ${error.message}`);
        });
    }, delay);
}



function closeGeneratedProjectWindow(record) {
    if (process.platform !== "win32") {
        log("External generated-window closure is supported on Windows only.");
        return Promise.resolve(false);
    }

    const targetName = path.basename(record.path);

    const script = `
$source = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class KimsBotWindowCloser {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr extra);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);

    public static string[] FindByTitle(string target) {
        var matches = new List<string>();

        EnumWindowsProc callback = delegate(IntPtr hWnd, IntPtr extra) {
            if (!IsWindowVisible(hWnd)) return true;

            var title = new StringBuilder(1024);
            GetWindowText(hWnd, title, title.Capacity);

            string windowTitle = title.ToString();

            if (!String.IsNullOrWhiteSpace(windowTitle) &&
                windowTitle.IndexOf(target, StringComparison.OrdinalIgnoreCase) >= 0) {
                matches.Add(windowTitle);
            }

            return true;
        };

        EnumWindows(callback, IntPtr.Zero);
        return matches.ToArray();
    }

    public static void RequestClose(string target) {
        EnumWindowsProc callback = delegate(IntPtr hWnd, IntPtr extra) {
            if (!IsWindowVisible(hWnd)) return true;

            var title = new StringBuilder(1024);
            GetWindowText(hWnd, title, title.Capacity);

            string windowTitle = title.ToString();

            if (!String.IsNullOrWhiteSpace(windowTitle) &&
                windowTitle.IndexOf(target, StringComparison.OrdinalIgnoreCase) >= 0) {
                PostMessage(hWnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
            }

            return true;
        };

        EnumWindows(callback, IntPtr.Zero);
    }
}
'@

Add-Type -TypeDefinition $source

$target = $env:KIMSBOT_TARGET_WINDOW
$before = [KimsBotWindowCloser]::FindByTitle($target)

if ($before.Length -eq 0) {
    Write-Output "WINDOW_CLOSED"
} else {
    [KimsBotWindowCloser]::RequestClose($target)
    Start-Sleep -Milliseconds 1200

    $after = [KimsBotWindowCloser]::FindByTitle($target)

    if ($after.Length -eq 0) {
        Write-Output "WINDOW_CLOSED"
    } else {
        Write-Output "WINDOW_STILL_OPEN"
        foreach ($window in $after) {
            Write-Output $window
        }
    }
}
`;

    return new Promise(resolve => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-Command", script],
            {
                windowsHide: true,
                timeout: 15000,
                env: {
                    ...process.env,
                    KIMSBOT_TARGET_WINDOW: targetName
                }
            },
            (error, stdout, stderr) => {
                if (error) {
                    resolve(false);
                    return;
                }

                const result = String(stdout || "");

                if (result.includes("WINDOW_CLOSED")) {
                    log(`Verified generated project window is closed: ${targetName}.`);
                    resolve(true);
                    return;
                }

                resolve(false);
            }
        );
    });
}


async function ensureGeneratedProjectWindowClosed(record) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
        const closed = await closeGeneratedProjectWindow(record);

        if (closed) return true;

        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    log(
        `Project window closure is still pending for ${record.name}; ` +
        `folder deletion has been postponed.`
    );

    return false;
}


function scheduleProjectWindowClose(record) {
    const delay = Math.max(0, record.dueAt - Date.now() - 5000);

    log(`Central window closure scheduled for ${record.name} at 2:55.`);

    setTimeout(async () => {
        if (await isRecoveryHoldActive()) {
            log(
                `Project-window closure blocked by the recovery hold; ` +
                `preserving ${record.name}.`
            );
            return;
        }

        log(`Requesting generated project window closure: ${record.name}.`);

        const closed = await closeGeneratedProjectWindow(record);

        if (!closed) {
            log(`Window remains open at 2:55. Final closure verification will run before deletion.`);
        }
    }, delay);
}


async function scheduleProjectCleanup(context, folder) {
    if (await isRecoveryHoldActive()) {
        log("Project retention recorded; recovery hold prevents cleanup scheduling.");
        return;
    }

    const record = {
        path: path.resolve(folder.uri.fsPath),
        name: folder.name,
        ownerWorkspacePath: currentWorkspacePath()
    };

    await context.globalState.update(
        "kimsbot.pendingProjectCleanup",
        record
    );

    log(`Project retained until the next project starts: ${record.name}.`);
}


async function resumeProjectCleanup(context) {
    if (await isRecoveryHoldActive()) {
        log("Pending project retained under the recovery hold.");
        return;
    }

    const record = context.globalState.get("kimsbot.pendingProjectCleanup");
    if (record?.path) {
        log(`Previous project retained for deletion at the next project startup: ${record.name}.`);
    }
}


async function chooseWorkspace() {
    const projectsRoot = path.join(os.homedir(), "KimsBotProjects");
    await fs.mkdir(projectsRoot, { recursive: true });

    const projectName = `KimsBot-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
    const projectPath = path.join(projectsRoot, projectName);

    await fs.mkdir(projectPath, { recursive: false });

    const folderUri = vscode.Uri.file(projectPath);



    return {
        uri: folderUri,
        name: projectName,
        index: 0,
    };
}

async function applyRepairFiles(folder, currentFiles, updates) {
    if (!Array.isArray(currentFiles) || !Array.isArray(updates) || updates.length === 0) {
        throw new Error("The repair response contains no usable file updates.");
    }

    const known = new Map();

    for (const file of currentFiles) {
        if (!file || typeof file.path !== "string" || typeof file.content !== "string") {
            throw new Error("The current project file manifest is invalid.");
        }
        if (known.has(file.path)) {
            throw new Error(`Duplicate project file in repair manifest: ${file.path}`);
        }
        known.set(file.path, file);
    }

    const seen = new Set();
    const rootPath = await fs.realpath(folder.uri.fsPath);
    let totalBytes = currentFiles.reduce(
        (sum, file) => sum + Buffer.byteLength(file.content, "utf8"),
        0
    );

    if (updates.length > known.size) {
        throw new Error("The repair response contains too many file updates.");
    }

    for (const update of updates) {
        if (
            !update ||
            typeof update.path !== "string" ||
            typeof update.content !== "string"
        ) {
            throw new Error("The repair response contains a malformed file.");
        }

        if (!known.has(update.path)) {
            throw new Error(`Repair attempted to create or modify an unknown file: ${update.path}`);
        }

        if (seen.has(update.path)) {
            throw new Error(`Repair returned a duplicate file: ${update.path}`);
        }
        seen.add(update.path);

        const segments = validateRelativePath(update.path);
        const target = vscode.Uri.joinPath(folder.uri, ...segments);
        const targetPath = path.resolve(target.fsPath);
        const relative = path.relative(rootPath, targetPath);

        if (
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative)
        ) {
            throw new Error(`Repair destination escapes the project folder: ${update.path}`);
        }

        const stat = await fs.lstat(targetPath);
        if (!stat.isFile() || stat.isSymbolicLink()) {
            throw new Error(`Repair target is not a regular project file: ${update.path}`);
        }

        const realTarget = await fs.realpath(targetPath);
        const realRelative = path.relative(rootPath, realTarget);
        if (
            realRelative === ".." ||
            realRelative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(realRelative)
        ) {
            throw new Error(`Repair target resolves outside the project folder: ${update.path}`);
        }

        const bytes = Buffer.byteLength(update.content, "utf8");
        if (bytes > 1_000_000) {
            throw new Error(`Repaired file exceeds the 1 MB limit: ${update.path}`);
        }

        totalBytes += bytes - Buffer.byteLength(known.get(update.path).content, "utf8");
        if (totalBytes > 10 * 1024 * 1024) {
            throw new Error("Repaired project exceeds the 10 MB local limit.");
        }

        // Overwrite only a verified, existing regular file inside this workspace.
        await fs.writeFile(targetPath, update.content, {
            encoding: "utf8",
            flag: "w"
        });

        const previous = known.get(update.path);
        known.set(update.path, {
            ...previous,
            content: update.content,
            language: update.language || previous.language
        });

        log(`Applied verified repair to existing file: ${update.path}`);
    }

    return currentFiles.map((file) => known.get(file.path));
}


async function launchDedicatedProjectWindow(context, job, folder) {
    const handoffPath = path.join(folder.uri.fsPath, HANDOFF_FILE);
    const resultPath = path.join(folder.uri.fsPath, RESULT_FILE);

    // Preserve an existing prepared handoff. Never overwrite or discard it.
    let existingHandoff = null;

    try {
        existingHandoff = JSON.parse(
            await fs.readFile(handoffPath, "utf8")
        );
    } catch (error) {
        if (!error || error.code !== "ENOENT") {
            throw error;
        }
    }

    if (existingHandoff) {
        const existingJob =
            existingHandoff.job || existingHandoff;

        if (
            !existingJob ||
            String(existingJob.job_id || "").toLowerCase() !==
                String(job.job_id || "").toLowerCase() ||
            String(existingJob.project_id || "").toLowerCase() !==
                String(job.project_id || "").toLowerCase()
        ) {
            throw new Error(
                "Refusing to launch: the existing local handoff belongs " +
                "to a different job or project."
            );
        }

        const existingPlan = existingJob.plan;
        const existingFiles = existingJob.files;

        if (
            (!Array.isArray(existingPlan) || existingPlan.length === 0) &&
            (!Array.isArray(existingFiles) || existingFiles.length === 0)
        ) {
            if (
                !Array.isArray(job.plan) ||
                job.plan.length === 0 ||
                !Array.isArray(job.files)
            ) {
                throw new Error(
                    "Refusing to update the local handoff: the incoming job " +
                    "does not contain a valid prepared project plan."
                );
            }

            const updatedHandoff = {
                ...existingHandoff,
                job,
                createdAt: new Date().toISOString(),
                controllerWorkspace: currentWorkspacePath()
            };

            const temporaryPath = `${handoffPath}.prepared.tmp`;

            await fs.writeFile(
                temporaryPath,
                JSON.stringify(updatedHandoff, null, 2),
                { encoding: "utf8", flag: "wx" }
            );

            await fs.rename(temporaryPath, handoffPath);

            log(
                `Updated matching empty handoff with the prepared project plan: ${job.job_id}.`
            );
        } else {
            log(
                `Reusing verified prepared local handoff for ${job.job_id}.`
            );
        }
    } else {
        await fs.writeFile(
            handoffPath,
            JSON.stringify({
                job,
                createdAt: new Date().toISOString(),
                controllerWorkspace: currentWorkspacePath()
            }),
            { encoding: "utf8", flag: "wx" }
        );

        log(`Saved secure local execution handoff for ${job.job_id}.`);
    }
    log(`Opening dedicated coding window: ${folder.uri.fsPath}`);

    // Ask the authenticated VS Code extension host to open the
    // generated project in a genuinely separate VS Code window.
    // This preserves the active profile and its SecretStorage credentials.
    log(`Requesting a dedicated VS Code project window: ${folder.uri.fsPath}`);

    const opened = await vscode.commands.executeCommand(
        "vscode.openFolder",
        folder.uri,
        { forceNewWindow: true }
    );

    if (opened === false) {
        throw new Error(
            `VS Code refused to open the dedicated project window: ${folder.uri.fsPath}`
        );
    }

    log(
        `VS Code accepted the dedicated project window request: ${folder.uri.fsPath}`
    );

    const startedAt = Date.now();
    let longWaitNoticeShown = false;
    let readProblemNoticeShown = false;

    // Never treat elapsed time as proof that the worker has stopped.
    // The controller retains the job until the dedicated window reports
    // an explicit completed/failed result.
    while (true) {
        try {
            const raw = await fs.readFile(resultPath, "utf8");

            let result;

            try {
                result = JSON.parse(raw);
            } catch {
                // The worker may still be writing its result file.
                await new Promise(resolve => setTimeout(resolve, 1000));
                continue;
            }

            if (!result || !["completed", "failed", "cancelled", "stale"].includes(result.status)) {
                await new Promise(resolve => setTimeout(resolve, 1000));
                continue;
            }

            const unidentifiedStartupFailure =
                result.status === "failed" &&
                result.job_id == null;

            if (result.job_id !== job.job_id && !unidentifiedStartupFailure) {
                log(
                    `Ignoring a ${result.status} result belonging to a ` +
                    "different or unidentified job."
                );
                await new Promise(resolve => setTimeout(resolve, 1000));
                continue;
            }

            if (unidentifiedStartupFailure) {
                log(
                    "Accepting an unidentified startup failure only to " +
                    "release the controller; the project will be preserved."
                );
            }

            await fs.unlink(resultPath).catch(() => {});
            return result;

        } catch (error) {
            if (error.code !== "ENOENT" && !readProblemNoticeShown) {
                log(
                    `Waiting for the dedicated worker result; ` +
                    `the result file is temporarily unavailable: ${error.message}`
                );
                readProblemNoticeShown = true;
            }
        }

        if (
            !longWaitNoticeShown &&
            Date.now() - startedAt >= 30 * 60 * 1000
        ) {
            log(
                `The dedicated worker is taking longer than 30 minutes. ` +
                `It remains active; no new project will start until it reports completion.`
            );
            longWaitNoticeShown = true;
        }

        await new Promise(resolve => setTimeout(resolve, 1000));
    }
}


async function reportWorkerStartupFailure(error) {
    if (await isRecoveryHoldActive()) {
        log(
            "RECOVERY HOLD ACTIVE: startup-failure reporting was deferred; " +
            "the pending handoff and workspace remain untouched."
        );
        return;
    }

    const workspace = currentWorkspacePath();

    if (!workspace || !isGeneratedProjectWorkspace()) {
        log("Dedicated worker startup failed outside a recognized generated workspace.");
        return;
    }

    const handoffPath = path.join(workspace, HANDOFF_FILE);
    const resultPath = path.join(workspace, RESULT_FILE);

    const message = error instanceof Error ? error.message : String(error);
    const diagnostic =
        error instanceof Error && error.stack
            ? `${message}\n\nStack trace:\n${error.stack}`
            : message;

    let jobId = null;

    try {
        const handoff = JSON.parse(await fs.readFile(handoffPath, "utf8"));
        jobId = handoff?.job?.job_id || null;
    } catch {
        // The result still needs to be written so the controller is released.
    }

    try {
        const failureLogDirectory = path.join(
            require("node:os").homedir(),
            ".kimsbot",
            "logs"
        );

        await fs.mkdir(failureLogDirectory, { recursive: true });
        await fs.appendFile(
            path.join(failureLogDirectory, "extension-failures.log"),
            [
                "",
                "=".repeat(90),
                `Timestamp: ${new Date().toISOString()}`,
                `Job: ${jobId || "Unavailable"}`,
                `Project: ${path.basename(workspace)}`,
                diagnostic,
                ""
            ].join("\n"),
            "utf8"
        );
    } catch (persistError) {
        log(`Could not persist worker startup diagnostics: ${persistError.message}`);
    }

    try {
        // The controller is waiting for this explicit result.
        await fs.writeFile(
            resultPath,
            JSON.stringify({
                status: "failed",
                job_id: jobId,
                error: diagnostic.slice(0, 10000)
            }),
            { encoding: "utf8", flag: "w" }
        );

        await fs.unlink(handoffPath).catch(() => {});
        log("Dedicated worker startup failure was reported to the controller.");

    } catch (resultError) {
        log(
            `Could not notify the controller about worker startup failure: ` +
            `${resultError.message}`
        );
    }
}


async function resumeGeneratedProjectJob(context) {
    const workspace = currentWorkspacePath();
    if (!workspace || !isGeneratedProjectWorkspace()) return;

    const handoffPath = path.join(workspace, HANDOFF_FILE);

    let handoff;

    try {
        handoff = JSON.parse(await fs.readFile(handoffPath, "utf8"));
    } catch (error) {
        if (error.code === "ENOENT") {
            log("Generated project handoff is missing; reporting startup failure.");
            await reportWorkerStartupFailure(
                new Error("The dedicated project window could not find its execution handoff.")
            );
            return;
        }
        throw error;
    }

    if (!handoff || !handoff.job || !handoff.job.job_id) {
        throw new Error("The generated project window received an invalid job handoff.");
    }

    if (await isRecoveryHoldActive(handoff.job)) {
        log(
            "RECOVERY HOLD ACTIVE: handoff UUID is not the explicitly " +
            "authorized TaskFlow job. The handoff and workspace remain untouched."
        );
        return;
    }

    await fs.unlink(handoffPath).catch(() => {});

    const folder = {
        uri: vscode.Uri.file(workspace),
        name: path.basename(workspace)
    };

    log(`Dedicated project window accepted job ${handoff.job.job_id}.`);
    await executeJob(context, handoff.job, { workerMode: true, folder });
}



class JobCancelledError extends Error {
    constructor(message = "The project was cancelled by its owner.") {
        super(message);
        this.name = "JobCancelledError";
    }
}

class JobStatusCheckError extends Error {
    constructor(message) {
        super(message);
        this.name = "JobStatusCheckError";
    }
}

class JobStaleError extends Error {
    constructor(message) {
        super(message);
        this.name = "JobStaleError";
    }
}

function throwIfJobCancelled(cancellationToken) {
    if (cancellationToken?.isCancellationRequested) {
        throw new JobCancelledError();
    }
}

async function assertCloudJobIsActive(context, jobId, control) {
    const retryDelays = [2000, 5000, 10000, 20000, 30000];
    let attempt = 0;
    let lastReportedError = "";

    while (!control.stopped) {
        let status = null;
        let detail = "";

        try {
            status = await request(
                context,
                `/extension/jobs/${jobId}/status`
            );
        } catch (error) {
            detail = error instanceof Error ? error.message : String(error);
        }

        if (status?.status === "cancelled") {
            control.cancelled = true;
            throw new JobCancelledError();
        }

        if (status?.status === "missing") {
            throw new JobStaleError(
                `Cloud no longer has job ${jobId}; obsolete local handoff released.`
            );
        }

        if (["claimed", "running"].includes(status?.status)) {
            control.statusUnavailable = false;
            control.statusError = null;
            log(`Cloud confirmed job ${jobId} is ${status.status}.`);
            return status;
        }

        if (!detail) {
            detail = `Cloud returned unexpected job status: ${String(status?.status)}`;
        }

        control.statusError = detail;

        if (detail !== lastReportedError || attempt === 0) {
            log(
                `Waiting to verify cloud job ${jobId}; no workspace or files ` +
                `will be created until the cloud confirms it is active. Detail: ${detail}`
            );
            lastReportedError = detail;
        }

        const delay = retryDelays[Math.min(attempt, retryDelays.length - 1)];
        attempt += 1;
        await new Promise(resolve => setTimeout(resolve, delay));
    }

    throw new JobStatusCheckError(
        `Cloud status verification stopped for job ${jobId}.`
    );
}

async function monitorCloudCancellation(context, jobId, cancellationSource, control) {
    const retryDelays = [2000, 5000, 10000, 20000, 30000];
    let attempt = 0;
    let lastReportedError = "";

    while (
        !control.stopped &&
        !cancellationSource.token.isCancellationRequested
    ) {
        try {
            const status = await request(
                context,
                `/extension/jobs/${jobId}/status`
            );

            if (status?.status === "cancelled") {
                control.cancelled = true;
                control.statusUnavailable = false;
                log(`Cloud cancellation received for job ${jobId}.`);
                cancellationSource.cancel();
                return;
            }

            if (["claimed", "running"].includes(status?.status)) {
                control.statusUnavailable = false;
                control.statusError = null;
                attempt = 0;
                lastReportedError = "";
                await new Promise(resolve => setTimeout(resolve, 2000));
                continue;
            }

            control.statusError =
                `Cloud returned unexpected job status: ${String(status?.status)}`;
        } catch (error) {
            control.statusError =
                error instanceof Error ? error.message : String(error);
        }

        // A failed status request is not proof of cancellation. Keep the
        // same execution alive and retry until cloud status is available.
        control.statusUnavailable = true;

        if (control.statusError !== lastReportedError || attempt === 0) {
            log(
                `Cloud cancellation monitoring temporarily unavailable for ` +
                `${jobId}; execution remains attached to the same job. ` +
                `Detail: ${control.statusError}`
            );
            lastReportedError = control.statusError;
        }

        const delay = retryDelays[Math.min(attempt, retryDelays.length - 1)];
        attempt += 1;
        await new Promise(resolve => setTimeout(resolve, delay));
    }
}

async function executeJob(context, job, options = {}) {
    if (await isRecoveryHoldActive(job)) {
        log(
            "RECOVERY HOLD ACTIVE: job is not the explicitly authorized " +
            "TaskFlow job; execution rejected without changing files."
        );
        return;
    }

    if (activeJobId) {
        log("An execution is already active; skipping another job.");
        return;
    }

    if (
        !job ||
        !job.job_id ||
        !Array.isArray(job.plan) ||
        job.plan.length === 0 ||
        !Array.isArray(job.files)
    ) {
        throw new Error("The local agent delivered an invalid incremental project plan.");
    }

    log(`ACTIVE KIMS BOT EXTENSION BUILD: ${require("./package.json").version}`);
    activeJobId = job.job_id;
    const workerMode = options.workerMode === true;
    let folder = options.folder || null;
    const cancellationSource = new vscode.CancellationTokenSource();
    const cancellationControl = {
        stopped: false,
        cancelled: false,
        statusUnavailable: false,
        statusError: null
    };
    let cancellationMonitor = Promise.resolve();

    try {
        // Never create a workspace or generate files until the cloud confirms
        // that this exact job is still claimed or running.
        await assertCloudJobIsActive(
            context,
            job.job_id,
            cancellationControl
        );

        cancellationMonitor = monitorCloudCancellation(
            context,
            job.job_id,
            cancellationSource,
            cancellationControl
        );

        acquireKeepAwake();
        throwIfJobCancelled(cancellationSource.token);
        const interactionMode = getInteractionMode();

        log(`Interaction mode: ${interactionMode}.`);

        if (interactionMode === "assisted") {
            const approval = await vscode.window.showWarningMessage(
                `Kims Bot is ready to generate ${resolveProjectTitle(job)}. Start this project?`,
                { modal: true },
                "Start project"
            );

            if (approval !== "Start project") {
                throw new Error("Project execution was declined in Assisted mode.");
            }
        }

        throwIfJobCancelled(cancellationSource.token);

        transitionExecutionState(
            EXECUTION_STATES.THINKING,
            `Preparing execution plan for job ${job.job_id}`
        );

        const pacing = getExecutionPacing();

        log(
            `Execution pacing: ${pacing.profile}; ` +
            `planning pause: ${pacing.thinkingPauseMs} ms; ` +
            `file-operation pause: ${pacing.fileWritePauseMs} ms.`
        );

        await waitForExecutionPause(pacing.thinkingPauseMs);
        throwIfJobCancelled(cancellationSource.token);

        transitionExecutionState(
            EXECUTION_STATES.PREPARING,
            "Creating an isolated project workspace"
        );

        if (!workerMode) {
            await deletePreviousProjectFoldersBeforeNewProject(
                context,
                folder?.uri?.fsPath || null
            );
        }

        folder = folder || await createProjectFolder(job.job_id, resolveProjectTitle(job));

        log(`Created autonomous project directory: ${folder.uri.fsPath}`);
        log(`Starting project ${job.job_id}.`);
        log(job.summary || "Generated project received.");

        // Preserve recovered files across the dedicated-window handoff.
        if (!Number.isInteger(job.next_file_index)) {
            job.next_file_index = job.files.length;
        }


        if (!workerMode) {
            transitionExecutionState(
                EXECUTION_STATES.WRITING,
                "Handing project execution to its dedicated VS Code window"
            );

            const result = await launchDedicatedProjectWindow(context, job, folder);

            if (result.status === "stale") {
                transitionExecutionState(
                    EXECUTION_STATES.STALE,
                    "The cloud job no longer exists; obsolete handoff skipped"
                );

                log(`STALE HANDOFF SKIPPED: ${job.job_id}.`);
                log(`Existing workspace preserved at: ${folder.uri.fsPath}`);

                vscode.window.showInformationMessage(
                    `Kims Bot skipped an obsolete handoff for ${folder.name}. Existing files were preserved.`
                );
                return;
            }

            if (result.status === "cancelled") {
                cancellationControl.cancelled = true;
                cancellationSource.cancel();
                throw new JobCancelledError();
            }

            if (result.status !== "completed") {
                const failureMessage =
                    result.error || "The dedicated project window reported a generation failure.";

                transitionExecutionState(
                    EXECUTION_STATES.FAILED,
                    failureMessage.slice(0, 240)
                );

                if (result.failure_reported === true) {
                    log(
                        "Dedicated-window failure was already reported by its worker; " +
                        "duplicate failure reporting was skipped."
                    );
                } else {
                    try {
                        await requestWithRetry(
                            context,
                            "/extension/failed",
                            {
                                method: "POST",
                                body: JSON.stringify({
                                    job_id: job.job_id,
                                    error: failureMessage.slice(0, 10000)
                                })
                            },
                            "Dedicated-window failure reporting",
                            cancellationSource.token
                        );
                        log("Dedicated-window failure successfully reported to the local agent.");
                    } catch (reportError) {
                        log(
                            `Dedicated-window failure report could not be confirmed: ${reportError.message}`
                        );
                    }
                }

                log(`Dedicated project worker failed: ${failureMessage}`);
                log(
                    `INCOMPLETE PROJECT PRESERVED: ${folder.name}. ` +
                    `No cleanup countdown was started.`
                );
                log(`Recovery workspace remains available at: ${folder.uri.fsPath}`);

                vscode.window.showWarningMessage(
                    `Kims Bot could not complete ${folder.name}. ` +
                    `Your incomplete project has been preserved for recovery.`
                );
                return;
            }

            transitionExecutionState(
                EXECUTION_STATES.REVIEW,
                "Dedicated window completed document review"
            );
            transitionExecutionState(
                EXECUTION_STATES.DIAGNOSTICS,
                "Dedicated window completed diagnostic collection"
            );
            transitionExecutionState(
                EXECUTION_STATES.VERIFYING,
                "Dedicated window completed verification"
            );
            transitionExecutionState(
                EXECUTION_STATES.REPORTING,
                "Dedicated window reported successful cloud completion"
            );

            await scheduleProjectCleanup(context, folder);

            transitionExecutionState(
                EXECUTION_STATES.OPENING,
                "Dedicated project window is already displaying the completed project"
            );
            transitionExecutionState(
                EXECUTION_STATES.COMPLETED,
                "Dedicated-window execution completed; cleanup countdown started"
            );

            log(`Dedicated project execution completed: ${folder.name}.`);
            vscode.window.showInformationMessage(
                `Kims Bot completed ${folder.name} in its own VS Code window. The project will be retained for 3 minutes.`
            );
            return;
        }

        transitionExecutionState(
            EXECUTION_STATES.WRITING,
            `Generating and writing ${job.plan.length} planned project files incrementally`
        );

        throwIfJobCancelled(cancellationSource.token);

        const written = await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: "Kims Bot is coding your project",
                cancellable: false
            },
            async () =>
                writePlannedFiles(
                    folder,
                    job,
                    context,
                    cancellationSource.token
                )
        );

        throwIfJobCancelled(cancellationSource.token);

        transitionExecutionState(
            EXECUTION_STATES.REVIEW,
            "Opening generated documents for actual VS Code language-service inspection"
        );

        let staticValidation = await validateGeneratedProject(folder, job.files);
        throwIfJobCancelled(cancellationSource.token);

        log(
            `Static integrity validation: ${staticValidation.status}; ` +
            `${staticValidation.checkedFiles} file(s) checked, ` +
            `${staticValidation.findings.length} finding(s).`
        );

        let syntaxValidation = await runProjectSyntaxChecks(
            folder, job.files, staticValidation, cancellationSource.token
        );
        throwIfJobCancelled(cancellationSource.token);
        log(`Source syntax validation: ${syntaxValidation.status}.`);

        let review = await reviewGeneratedFiles(folder, job.files);
        throwIfJobCancelled(cancellationSource.token);

        transitionExecutionState(
            EXECUTION_STATES.DIAGNOSTICS,
            "Collecting actual VS Code diagnostics for the generated workspace"
        );

        let diagnostics = await collectDiagnostics(folder);
        throwIfJobCancelled(cancellationSource.token);
        let repairAttempts = 0;
        let correctionInterrupted = false;

        while (
            repairAttempts < 2 &&
            diagnostics.some(
                (item) => item.severity === vscode.DiagnosticSeverity.Error
            )
        ) {
            repairAttempts += 1;

            const errors = diagnostics
                .filter((item) => item.severity === vscode.DiagnosticSeverity.Error)
                .slice(0, 100);

            transitionExecutionState(
                EXECUTION_STATES.CORRECTING,
                `Requesting targeted AI corrections for ${errors.length} editor error(s), attempt ${repairAttempts} of 2`
            );

            log(`Starting diagnostic-driven correction attempt ${repairAttempts} of 2.`);

            let response;

            try {
                throwIfJobCancelled(cancellationSource.token);
                response = await request(context, "/extension/repair", {
                    method: "POST",
                    body: JSON.stringify({
                        job_id: job.job_id,
                        attempt: repairAttempts,
                        diagnostics: errors,
                        files: job.files
                    })
                });

                if (!response.repair || !Array.isArray(response.repair.files)) {
                    throw new Error("The local agent returned an invalid repair response.");
                }

                job.files = await applyRepairFiles(
                    folder,
                    job.files,
                    response.repair.files
                );
            } catch (repairError) {
                if (
                    repairError instanceof JobCancelledError ||
                    cancellationSource.token.isCancellationRequested
                ) {
                    throw new JobCancelledError();
                }
                correctionInterrupted = true;

                staticValidation = await validateGeneratedProject(folder, job.files);
                throwIfJobCancelled(cancellationSource.token);

                syntaxValidation = await runProjectSyntaxChecks(
                    folder, job.files, staticValidation, cancellationSource.token
                );
                throwIfJobCancelled(cancellationSource.token);
                log(`Source syntax validation after interrupted correction: ${syntaxValidation.status}.`);

                const reason = repairError instanceof Error
                    ? repairError.message
                    : String(repairError);

                log(
                    `Correction attempt ${repairAttempts} could not be completed: ${reason}`
                );

                log(
                    `Integrity recheck after interrupted repair: ${staticValidation.status}.`
                );

                log(
                    "Preserving generated files and continuing verification with the existing diagnostics."
                );

                transitionExecutionState(
                    EXECUTION_STATES.REVIEW,
                    "Repair was unavailable; preserving the current generated workspace"
                );

                transitionExecutionState(
                    EXECUTION_STATES.DIAGNOSTICS,
                    "Continuing verification with the previously collected diagnostics"
                );

                break;
            }

            log(
                `Applied ${response.repair.files.length} corrected file(s): ` +
                `${response.repair.summary || "No repair summary supplied."}`
            );

            staticValidation = await validateGeneratedProject(folder, job.files);
            throwIfJobCancelled(cancellationSource.token);

            syntaxValidation = await runProjectSyntaxChecks(
                folder, job.files, staticValidation, cancellationSource.token
            );
            throwIfJobCancelled(cancellationSource.token);
            log(`Source syntax validation after correction: ${syntaxValidation.status}.`);

            log(
                `Static integrity validation after correction: ${staticValidation.status}; ` +
                `${staticValidation.checkedFiles} file(s) checked, ` +
                `${staticValidation.findings.length} finding(s).`
            );

            transitionExecutionState(
                EXECUTION_STATES.REVIEW,
                "Reopening corrected documents for language-service review"
            );

            throwIfJobCancelled(cancellationSource.token);
            review = await reviewGeneratedFiles(folder, job.files);
            throwIfJobCancelled(cancellationSource.token);

            transitionExecutionState(
                EXECUTION_STATES.DIAGNOSTICS,
                "Recollecting editor diagnostics after applying corrections"
            );

            diagnostics = await collectDiagnostics(folder);
            throwIfJobCancelled(cancellationSource.token);

            log(
                `After correction ${repairAttempts}: ` +
                `${diagnostics.filter((item) => item.severity === vscode.DiagnosticSeverity.Error).length} error(s) remain.`
            );
        }

        const diagnosticSummary = summarizeDiagnostics(diagnostics);

        transitionExecutionState(
            EXECUTION_STATES.VERIFYING,
            "Classifying editor diagnostics and preparing an honest verification result"
        );

        const verification = buildVerificationReport(
            review,
            diagnostics,
            staticValidation,
            syntaxValidation
        );
        verification.repairAttempts = repairAttempts;
        verification.correctionInterrupted = correctionInterrupted;
        verification.correctionLimitReached = (
            repairAttempts === 2 &&
            diagnosticSummary.errors > 0
        );

        log(`Verification status: ${verification.status}.`);

        log(
            `Diagnostic results: ${diagnosticSummary.errors} error(s), ` +
            `${diagnosticSummary.warnings} warning(s), ` +
            `${diagnosticSummary.information} information, ` +
            `${diagnosticSummary.hints} hint(s).`
        );

        throwIfJobCancelled(cancellationSource.token);

        transitionExecutionState(
            EXECUTION_STATES.REPORTING,
            "Submitting execution, review, diagnostics and verification results"
        );

        throwIfJobCancelled(cancellationSource.token);
        await reportCompletionWithRetry(
            context,
            job.job_id,
            {
                writtenFiles: written,
                files: job.files,
                review,
                diagnostics,
                diagnosticSummary,
                verification,
                workspace: folder.name,
                workspacePath: folder.uri.fsPath,
                executionStatus: "files_written"
            },
            cancellationSource.token
        );


        if (workerMode) {
            const resultPath = path.join(folder.uri.fsPath, RESULT_FILE);

            await fs.writeFile(
                resultPath,
                JSON.stringify({
                    status: "completed",
                    job_id: job.job_id,
                    project: folder.name,
                    files: written.length,
                    verification
                }),
                { encoding: "utf8", flag: "w" }
            );

            transitionExecutionState(
                EXECUTION_STATES.COMPLETED,
                `${written.length} file(s) saved and reported to the controller`
            );

            log("Dedicated worker reported completion to the original controller.");
            vscode.window.showInformationMessage(
                `Kims Bot completed ${folder.name}. The controller will manage its retention and cleanup.`
            );
            return;
        }

        // Countdown begins only after every file has been saved
        // and the cloud has accepted the completion report.
        const currentFolders = vscode.workspace.workspaceFolders || [];
        const generatedFolderIndex = currentFolders.findIndex(
            item => samePath(item.uri.fsPath, folder.uri.fsPath)
        );

        if (generatedFolderIndex >= 0) {
            vscode.workspace.updateWorkspaceFolders(generatedFolderIndex, 1);
            log("Removed the temporary project root from the controller workspace.");
        }

        await scheduleProjectCleanup(context, folder);

        transitionExecutionState(
            EXECUTION_STATES.OPENING,
            "Opening the completed workspace after cleanup scheduling is persisted"
        );

        // Open only after the cleanup record is persisted.
        log(`Attempting to open completed workspace: ${folder.uri.fsPath}`);

        try {
            let shouldOpen = true;

            if (interactionMode === "controlled") {
                const approval = await vscode.window.showInformationMessage(
                    `Project ${folder.name} is ready. Open it in a new VS Code window?`,
                    "Open project",
                    "Keep closed"
                );

                shouldOpen = approval === "Open project";
            }

            if (shouldOpen) {
                await vscode.commands.executeCommand(
                    "vscode.openFolder",
                    folder.uri,
                    { forceNewWindow: true }
                );
                log(`Opened completed project workspace: ${folder.uri.fsPath}`);
            } else {
                log("Controlled mode: project completed and saved without opening a new window.");
                vscode.window.showInformationMessage(
                    `Kims Bot generated ${folder.name}. The workspace was saved but not opened.`
                );
            }
        } catch (openError) {
            log(`Could not automatically open project workspace: ${openError.message}`);
            // Keep the issue in the output log without interrupting the user.

        }


        transitionExecutionState(
            EXECUTION_STATES.COMPLETED,
            `${written.length} file(s) saved; cleanup countdown started`
        );

        log(`Project ${job.job_id} completed. ${written.length} file(s) saved.`);
        log("The 3-minute automatic cleanup countdown has started.");

        vscode.window.showInformationMessage(
            `Kims Bot completed ${folder.name}: ${written.length} files. Your project is ready in a new VS Code window and will be retained for 3 minutes.`
        );

    } catch (error) {
        if (error instanceof JobStaleError) {
            const message = "This local handoff refers to a cloud job that no longer exists.";

            try {
                transitionExecutionState(
                    EXECUTION_STATES.STALE,
                    message
                );
            } catch (stateError) {
                log(`Stale-job state transition error: ${stateError.message}`);
            }

            log(`STALE HANDOFF SKIPPED: ${job.job_id}.`);

            if (folder) {
                log(`Existing workspace preserved at: ${folder.uri.fsPath}`);
            }

            if (workerMode && folder) {
                try {
                    await fs.writeFile(
                        path.join(folder.uri.fsPath, RESULT_FILE),
                        JSON.stringify({
                            status: "stale",
                            job_id: job.job_id,
                            project: folder.name,
                            message
                        }),
                        { encoding: "utf8", flag: "w" }
                    );
                } catch (resultError) {
                    log(`Could not write stale worker result: ${resultError.message}`);
                }
            }

            vscode.window.showInformationMessage(
                "Kims Bot skipped an obsolete job handoff. Existing project files were preserved."
            );
            return;
        }

        // A status-check failure is not a generation failure. Do not create
        // a folder, report /failed, or acknowledge cancellation. Keep the
        // local handoff available for retry after the bridge is healthy.
        if (error instanceof JobStatusCheckError) {
            const detail =
                cancellationControl.statusError ||
                (error instanceof Error ? error.message : String(error));

            log(
                `JOB HANDOFF PAUSED: cloud status could not be verified for ` +
                `${job.job_id}. No workspace was created and no files were generated.`
            );
            log(`Status check detail: ${detail}`);

            vscode.window.showWarningMessage(
                "Kims Bot paused this job because it could not verify the cloud job status. " +
                "No new workspace was created. The job will be retried when the local bridge is available."
            );
            return;
        }

        const wasCancelled =
            error instanceof JobCancelledError ||
            cancellationSource.token.isCancellationRequested ||
            cancellationControl.cancelled;

        if (wasCancelled) {
            const message = "Project cancelled by its owner.";

            try {
                transitionExecutionState(
                    EXECUTION_STATES.CANCELLED,
                    message
                );
            } catch (stateError) {
                log(`Cancellation state transition error: ${stateError.message}`);
            }

            log(`CANCELLED: project ${job.job_id}.`);

            if (folder) {
                log(`PARTIAL PROJECT PRESERVED: ${folder.name}.`);
                log(`Recovery workspace remains available at: ${folder.uri.fsPath}`);
            }

            if (workerMode && folder) {
                try {
                    await fs.writeFile(
                        path.join(folder.uri.fsPath, RESULT_FILE),
                        JSON.stringify({
                            status: "cancelled",
                            job_id: job.job_id,
                            project: folder.name,
                            message
                        }),
                        { encoding: "utf8", flag: "w" }
                    );
                } catch (resultError) {
                    log(`Could not write cancelled worker result: ${resultError.message}`);
                }
            }

            // Release the matching local handoff even when cancellation was
            // detected before a project folder had to be created.
            try {
                await request(
                    context,
                    `/extension/jobs/${job.job_id}/cancelled`,
                    { method: "POST" }
                );
            } catch (ackError) {
                log(`Could not acknowledge cloud cancellation to the local agent: ${
                    ackError instanceof Error ? ackError.message : String(ackError)
                }`);
            }

            vscode.window.showInformationMessage(
                `Kims Bot cancelled ${folder ? folder.name : "the project"}. Any generated files have been preserved.`
            );
            return;
        }

        const message = error instanceof Error ? error.message : String(error);
        const diagnostic =
            error instanceof Error && error.stack
                ? `${message}\n\nStack trace:\n${error.stack}`
                : message;

        try {
            transitionExecutionState(
                EXECUTION_STATES.FAILED,
                message.slice(0, 240)
            );
        } catch (stateError) {
            log(`Execution state transition error: ${stateError.message}`);
        }

        log(`Project ${job.job_id} encountered a failure. Full details are being saved to the diagnostic log.`);

        // Preserve complete failure diagnostics outside the temporary project.
        const failureLogDirectory = require("node:path").join(
            require("node:os").homedir(),
            ".kimsbot",
            "logs"
        );
        const failureLogPath = require("node:path").join(
            failureLogDirectory,
            "extension-failures.log"
        );

        try {
            await require("node:fs/promises").mkdir(failureLogDirectory, { recursive: true });
            await require("node:fs/promises").appendFile(
                failureLogPath,
                [
                    "",
                    "=".repeat(90),
                    `Timestamp: ${new Date().toISOString()}`,
                    `Job: ${job.job_id}`,
                    `Project: ${folder ? folder.name : "Not created"}`,
                    `Workspace: ${vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "Unavailable"}`,
                    diagnostic,
                    ""
                ].join("\\n"),
                "utf8"
            );
            log(`Persistent failure diagnostics saved: ${failureLogPath}`);
        } catch (persistError) {
            log(`Could not save persistent failure diagnostics: ${persistError.message}`);
        }


        // Failed and incomplete projects must remain available for recovery.
        // Cleanup is scheduled only by the successful-completion paths.
        if (folder) {
            log(
                `INCOMPLETE PROJECT PRESERVED: ${folder.name}. ` +
                `No cleanup countdown was started.`
            );
            log(`Recovery workspace remains available at: ${folder.uri.fsPath}`);
        }

        let failureReported = false;

        if (
            workerMode &&
            message.startsWith(
                "Writer stopped to preserve unsaved editor changes:"
            )
        ) {
            try {
                await activateExactJobRecoveryHold(job);
            } catch (holdError) {
                log(
                    `Could not activate exact-job recovery hold: ${holdError.message}. ` +
                    "The project workspace remains preserved."
                );
                vscode.window.showErrorMessage(
                    "Kims Bot could not safely authorize recovery. No replacement project will be started automatically."
                );
            }
        }

        try {
            await request(context, "/extension/failed", {
                method: "POST",
                body: JSON.stringify({
                    job_id: job.job_id,
                    error: diagnostic.slice(0, 10000)
                })
            });
            failureReported = true;
        } catch (reportError) {
            log(`Could not report the failure to the local agent: ${reportError.message}`);
        }

        if (workerMode && folder) {
            try {
                await fs.writeFile(
                    path.join(folder.uri.fsPath, RESULT_FILE),
                    JSON.stringify({
                        status: "failed",
                        job_id: job.job_id,
                        project: folder.name,
                        error: diagnostic.slice(0, 10000),
                        failure_reported: failureReported
                    }),
                    { encoding: "utf8", flag: "w" }
                );
            } catch (resultError) {
                log(`Could not report worker failure to controller: ${resultError.message}`);
            }
        }

        // Failures remain recorded in the persistent diagnostic log without popup spam.
    } finally {
        cancellationControl.stopped = true;
        await cancellationMonitor.catch(() => {});
        cancellationSource.dispose();
        releaseKeepAwake();
        activeJobId = null;
    }
}

async function validateGeneratedProject(folder, files) {
    const findings = [];
    const seen = new Set();
    let checkedFiles = 0;

    const addFinding = (severity, code, file, message) => {
        if (findings.length < 200) {
            findings.push({ severity, code, file: file || null, message });
        }
    };

    const normalize = value =>
        value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    if (!Array.isArray(files) || files.length === 0) {
        addFinding("error", "empty_manifest", null,
            "The generated project contains no files to validate.");
        return {
            status: "failed",
            checkedFiles: 0,
            findings
        };
    }

    let rootPath;

    try {
        rootPath = await fs.realpath(folder.uri.fsPath);
    } catch (error) {
        addFinding("error", "workspace_unavailable", null,
            `Could not resolve the project workspace: ${error.message}`);
        return {
            status: "failed",
            checkedFiles: 0,
            findings
        };
    }

    for (const file of files) {
        if (
            !file ||
            typeof file.path !== "string" ||
            typeof file.content !== "string"
        ) {
            addFinding("error", "invalid_manifest_entry", null,
                "A generated file entry has an invalid path or content.");
            continue;
        }

        let segments;

        try {
            segments = validateRelativePath(file.path);
        } catch (error) {
            addFinding("error", "unsafe_path", file.path, error.message);
            continue;
        }

        const normalizedPath = segments.join("/").toLowerCase();

        if (seen.has(normalizedPath)) {
            addFinding("error", "duplicate_path", file.path,
                "The project manifest contains a duplicate path.");
            continue;
        }

        seen.add(normalizedPath);

        const targetPath = path.resolve(rootPath, ...segments);
        const relative = path.relative(rootPath, targetPath);

        if (
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative)
        ) {
            addFinding("error", "path_escape", file.path,
                "The generated file resolves outside the project workspace.");
            continue;
        }

        try {
            const stat = await fs.lstat(targetPath);

            if (!stat.isFile() || stat.isSymbolicLink()) {
                addFinding("error", "not_regular_file", file.path,
                    "The generated path is not a regular file.");
                continue;
            }

            const realTarget = await fs.realpath(targetPath);
            const realRelative = path.relative(rootPath, realTarget);

            if (
                realRelative === ".." ||
                realRelative.startsWith(`..${path.sep}`) ||
                path.isAbsolute(realRelative)
            ) {
                addFinding("error", "resolved_path_escape", file.path,
                    "The generated file resolves outside the project workspace.");
                continue;
            }

            const actual = normalize(await fs.readFile(targetPath, "utf8"));

            const fileName = path.basename(file.path).toLowerCase();
            const isJsonConfig = path.extname(file.path).toLowerCase() === ".json";
            const supportsJsonc = (
                fileName === "tsconfig.json" ||
                fileName === "jsconfig.json"
            );

            if (isJsonConfig && !supportsJsonc) {
                try {
                    JSON.parse(actual);
                } catch (error) {
                    addFinding("error", "malformed_json", file.path,
                        `The saved JSON file is invalid: ${error.message}`);
                }
            }

            // Compare against the exact manifest content. Initial files are
            // normalized before writing; repaired files retain their exact
            // returned content. JSON syntax is validated independently above.
            const expected = normalize(file.content);

            if (actual !== expected) {
                addFinding("error", "content_mismatch", file.path,
                    "Saved file content does not match the generated file manifest.");
                continue;
            }

            checkedFiles += 1;
        } catch (error) {
            addFinding("error", "file_unavailable", file.path,
                `Could not verify the generated file: ${error.message}`);
        }
    }

    return {
        status: findings.some(item => item.severity === "error")
            ? "failed"
            : "passed",
        checkedFiles,
        totalFiles: files.length,
        findings
    };
}


async function reviewGeneratedFiles(folder, files) {
    const reviewed = [];

    for (const file of files) {
        const segments = validateRelativePath(file.path);
        const uri = vscode.Uri.joinPath(folder.uri, ...segments);

        // Opening a document activates the relevant VS Code language services
        // without stealing focus or creating visible editor tabs.
        const document = await vscode.workspace.openTextDocument(uri);
        const content = document.getText();

        reviewed.push({
            path: file.path,
            language: document.languageId,
            lineCount: document.lineCount,
            characterCount: content.length
        });

        log(
            `Reviewed ${file.path} ` +
            `(language: ${document.languageId}, lines: ${document.lineCount}).`
        );
    }

    // Give activated language services a short opportunity to publish diagnostics.
    if (reviewed.length > 0) {
        await new Promise(resolve => setTimeout(resolve, 1500));
    }

    return reviewed;
}

function summarizeDiagnostics(diagnostics) {
    return diagnostics.reduce(
        (summary, diagnostic) => {
            if (diagnostic.severity === 0) summary.errors += 1;
            else if (diagnostic.severity === 1) summary.warnings += 1;
            else if (diagnostic.severity === 2) summary.information += 1;
            else if (diagnostic.severity === 3) summary.hints += 1;

            return summary;
        },
        { errors: 0, warnings: 0, information: 0, hints: 0 }
    );
}


async function runReadOnlySyntaxCommand(
    command, args, folder, cancellationToken, timeoutMs
) {
    return new Promise((resolve, reject) => {
        let subscription = null;

        const child = execFile(command, args, {
            cwd: folder.uri.fsPath,
            windowsHide: true,
            timeout: timeoutMs,
            maxBuffer: 256 * 1024,
            encoding: "utf8"
        }, (error, stdout, stderr) => {
            subscription?.dispose();

            if (cancellationToken?.isCancellationRequested) {
                reject(new JobCancelledError());
                return;
            }

            const output = `${stderr || ""}${stdout || ""}`.trim().slice(0, 4000);

            if (error?.code === "ENOENT") {
                resolve({ status: "not_run", reason: `${command} is unavailable.`, output });
            } else if (error?.code === "ETIMEDOUT" || error?.killed) {
                resolve({ status: "incomplete", reason: `${command} syntax check timed out.`, output });
            } else {
                resolve({
                    status: error ? "failed" : "passed",
                    reason: error ? "Syntax check reported an error." : null,
                    output
                });
            }
        });

        if (cancellationToken?.onCancellationRequested) {
            subscription = cancellationToken.onCancellationRequested(() => child.kill());
        }
    });
}

async function runProjectSyntaxChecks(folder, files, integrity, cancellationToken) {
    const result = {
        status: "not_run",
        javascript: { status: "not_applicable", checkedFiles: 0, findings: [] },
        python: { status: "not_applicable", checkedFiles: 0, findings: [] },
        unsupported: { count: 0, extensions: [] },
        reason: null
    };

    if (integrity?.status !== "passed") {
        result.reason = "Skipped because static integrity validation did not pass.";
        return result;
    }

    const manifest = Array.isArray(files) ? files : [];
    const jsFiles = manifest.filter(file => /\.(?:js|mjs|cjs)$/i.test(file.path));
    const pyFiles = manifest.filter(file => /\.py$/i.test(file.path));
    const unsupported = [...new Set(
        manifest
            .filter(file => /\.(?:jsx|tsx|ts)$/i.test(file.path))
            .map(file => path.extname(file.path).toLowerCase())
    )].sort();

    result.unsupported = {
        count: manifest.filter(file => /\.(?:jsx|tsx|ts)$/i.test(file.path)).length,
        extensions: unsupported
    };

    const root = path.resolve(folder.uri.fsPath);
    const resolveFile = file => {
        const absolute = path.resolve(root, ...file.path.split(/[\\/]/));
        if (absolute !== root && !absolute.startsWith(root + path.sep)) {
            throw new Error(`Syntax-check path escaped workspace: ${file.path}`);
        }
        return absolute;
    };

    const deadline = Date.now() + 45000;

    if (jsFiles.length) {
        result.javascript.status = "passed";

        for (const file of jsFiles.slice(0, 20)) {
            throwIfJobCancelled(cancellationToken);

            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                result.javascript.status = "incomplete";
                result.javascript.findings.push({
                    message: "Overall syntax-check time limit reached."
                });
                break;
            }

            const check = await runReadOnlySyntaxCommand(
                "node",
                ["--check", resolveFile(file)],
                folder,
                cancellationToken,
                Math.min(8000, remaining)
            );

            throwIfJobCancelled(cancellationToken);

            if (check.status === "passed" || check.status === "failed") {
                result.javascript.checkedFiles += 1;
            }

            if (check.status !== "passed") {
                result.javascript.findings.push({
                    file: file.path,
                    status: check.status,
                    message: check.output || check.reason || "Check did not complete."
                });
                result.javascript.status =
                    check.status === "failed" ? "failed" : "incomplete";
            }

            if (result.javascript.status === "failed") break;
        }

        if (jsFiles.length > 20) {
            result.javascript.status = "incomplete";
            result.javascript.findings.push({
                message: `${jsFiles.length - 20} JavaScript file(s) skipped by the 20-file limit.`
            });
        }
    }

    if (pyFiles.length) {
        throwIfJobCancelled(cancellationToken);

        if (pyFiles.length > 50 || Date.now() >= deadline) {
            result.python.status = "incomplete";
            result.python.findings.push({
                message: pyFiles.length > 50
                    ? "Python file count exceeds the 50-file syntax-check limit."
                    : "Overall syntax-check time limit reached."
            });
        } else {
            const script = [
                "import ast, pathlib, sys",
                "errors = []",
                "for name in sys.argv[1:]:",
                " try:",
                "  ast.parse(pathlib.Path(name).read_text(encoding='utf-8'), filename=name)",
                " except (SyntaxError, UnicodeError, OSError) as exc:",
                "  errors.append(f'{name}: {exc}')",
                "for error in errors: print(error)",
                "sys.exit(1 if errors else 0)"
            ].join("\n");

            const check = await runReadOnlySyntaxCommand(
                "python",
                ["-c", script, ...pyFiles.map(resolveFile)],
                folder,
                cancellationToken,
                Math.min(10000, deadline - Date.now())
            );

            throwIfJobCancelled(cancellationToken);

            if (check.status === "passed" || check.status === "failed") {
                result.python.checkedFiles = pyFiles.length;
            }

            result.python.status = check.status;

            if (check.status !== "passed") {
                result.python.findings.push({
                    status: check.status,
                    message: check.output || check.reason || "Check did not complete."
                });
            }
        }
    }

    const statuses = [result.javascript.status, result.python.status];

    if (statuses.every(status => status === "not_applicable")) {
        result.status = "not_applicable";
        result.reason = "No supported JavaScript or Python source files were present.";
    } else if (statuses.includes("failed")) {
        result.status = "failed";
    } else if (statuses.includes("incomplete") || statuses.includes("not_run")) {
        result.status = "incomplete";
    } else if (unsupported.length) {
        result.status = "passed_with_limits";
    } else {
        result.status = "passed";
    }

    return result;
}

function buildVerificationReport(
    review,
    diagnostics,
    staticValidation,
    syntaxValidation
) {
    const summary = summarizeDiagnostics(diagnostics);
    const integrity = staticValidation || {
        status: "not_run",
        checkedFiles: 0,
        totalFiles: 0,
        findings: []
    };
    const syntax = syntaxValidation || {
        status: "not_run",
        javascript: { status: "not_run", checkedFiles: 0, findings: [] },
        python: { status: "not_run", checkedFiles: 0, findings: [] },
        unsupported: { count: 0, extensions: [] },
        reason: "Syntax checks were not run."
    };

    let status = "checks_completed_with_limits";

    if (integrity.status === "failed") {
        status = "integrity_issues_found";
    } else if (syntax.status === "failed") {
        status = "syntax_issues_found";
    } else if (summary.errors > 0) {
        status = "editor_issues_found";
    } else if (summary.warnings > 0) {
        status = "warnings_found";
    } else if (
        integrity.status === "passed" &&
        syntax.status === "passed" &&
        review.length > 0
    ) {
        status = "static_editor_syntax_checks_passed";
    } else if (integrity.status !== "passed" || review.length === 0) {
        status = "verification_incomplete";
    }

    return {
        status,
        reviewedFiles: review.length,
        diagnosticCount: diagnostics.length,
        diagnostics: summary,
        integrity,
        checks: {
            filesReviewed: review.length > 0,
            editorDiagnosticsCollected: true,
            compilerExecuted: false,
            automatedTestsExecuted: false,
            staticIntegrity: {
                status: integrity.status,
                checkedFiles: integrity.checkedFiles,
                findings: integrity.findings
            },
            syntax,
            compiler: {
                status: "not_run",
                reason: "Full project compilation/build is not run; only safe source syntax checks are performed."
            },
            automatedTests: {
                status: "not_run",
                reason: "Generated project tests are not executed automatically."
            }
        },
        completedAt: new Date().toISOString()
    };
}

async function collectDiagnostics(folder) {
    const results = [];

    for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
        const relative = path.relative(folder.uri.fsPath, uri.fsPath);

        if (
            relative === ".." ||
            relative.startsWith(`..${path.sep}`) ||
            path.isAbsolute(relative)
        ) {
            continue;
        }

        for (const diagnostic of diagnostics) {
            results.push({
                file: relative.replace(/\\/g, "/"),
                message: diagnostic.message,
                severity: diagnostic.severity,
                line: diagnostic.range.start.line + 1,
                column: diagnostic.range.start.character + 1,
                source: diagnostic.source || null
            });
        }
    }

    return results.slice(0, 500);
}

async function pollOnce(context) {
    const recoveryHoldActive = await isRecoveryHoldActive();
    const authorization = recoveryHoldActive
        ? await getTaskflowAuthorization()
        : null;

    if (recoveryHoldActive && !authorization) {
        if (!recoveryHoldNoticeShown) {
            log(
                "RECOVERY HOLD ACTIVE: retrieval is blocked because no valid " +
                "two-ID TaskFlow authorization is available."
            );
            recoveryHoldNoticeShown = true;
        }
        return;
    }

    if (recoveryHoldActive && !recoveryHoldNoticeShown) {
        log(
            "RECOVERY HOLD ACTIVE: prepared-job retrieval is enabled; " +
            "execution remains restricted to the exact authorized job and project."
        );
    }

    recoveryHoldNoticeShown = false;

    // Recover the exact authorized local handoff independently of the
    // ordinary queue lock. A separate guard prevents duplicate launches.
    if (recoveryHoldActive) {
        if (
            recoveryHandoffLaunchStarted ||
            recoveryHandoffCheckInProgress
        ) {
            return;
        }

        recoveryHandoffCheckInProgress = true;

        try {
            const recoveryRoot = path.join(os.homedir(), "KimsBotProjects");
            const recoveryEntries = await fs.readdir(recoveryRoot, { withFileTypes: true });
            let recoveryFolder = null;
            let recoveryScanUncertain = false;

            // Find the preserved workspace by the exact authorized job
            // and project IDs. Do not release the hold if a result file
            // exists but cannot be read.
            for (const entry of recoveryEntries) {
                if (!entry.isDirectory()) continue;

                const candidateFolder = path.join(recoveryRoot, entry.name);
                const candidateResultPath = path.join(candidateFolder, RESULT_FILE);

                try {
                    const candidateResult = JSON.parse(
                        await fs.readFile(candidateResultPath, "utf8")
                    );

                    if (
                        String(candidateResult.job_id || "").toLowerCase() ===
                            authorization.job_id &&
                        String(candidateResult.project_id || "").toLowerCase() ===
                            authorization.project_id
                    ) {
                        recoveryFolder = candidateFolder;
                        break;
                    }
                } catch (error) {
                    if (error && error.code !== "ENOENT") {
                        recoveryScanUncertain = true;
                        log(`Skipping unreadable recovery result in ${entry.name}: ${error.message}`);
                    }
                }
            }

            if (!recoveryFolder) {
                if (recoveryScanUncertain) {
                    log(
                        "RECOVERY HOLD ACTIVE: no matching workspace was found, " +
                        "but at least one recovery result could not be read. " +
                        "The hold remains in place to protect recoverable work."
                    );
                    return;
                }

                log(
                    "No preserved workspace matches the exact authorized job " +
                    "and project. Releasing the stale recovery hold."
                );

                await releaseExactJobRecoveryHold(authorization);
                return;
            }

            // Retrieve only the job authorized by the recovery hold.
            const preparedResponse = await request(context, "/extension/next");
            const recoveryJob = preparedResponse && preparedResponse.job;

            if (
                !recoveryJob ||
                String(recoveryJob.job_id || "").toLowerCase() !== authorization.job_id ||
                String(recoveryJob.project_id || "").toLowerCase() !== authorization.project_id
            ) {
                log(
                    "RECOVERY HOLD ACTIVE: the exact authorized job is not " +
                    "prepared yet. No unrelated job will be launched."
                );
                return;
            }

            if (
                !Array.isArray(recoveryJob.plan) ||
                recoveryJob.plan.length === 0 ||
                !Array.isArray(recoveryJob.files)
            ) {
                log(
                    "RECOVERY HOLD ACTIVE: the authorized job returned an " +
                    "invalid plan or checkpoint. Workspace remains untouched."
                );
                return;
            }

            // Prevent the previous failure result from being mistaken for
            // the result of this recovery attempt.
            await fs.unlink(path.join(recoveryFolder, RESULT_FILE)).catch(error => {
                if (error && error.code !== "ENOENT") throw error;
            });

            log(
                "RECOVERY HOLD ACTIVE: verified the exact authorized local " +
                "handoff. Opening its dedicated project window."
            );

            const recoveryFolderHandle = {
                uri: vscode.Uri.file(recoveryFolder),
                name: path.basename(recoveryFolder)
            };

            // Set this before awaiting the launcher. It remains set after
            // process startup so timer ticks cannot open duplicate windows.
            recoveryHandoffLaunchStarted = true;

            try {
                const result = await launchDedicatedProjectWindow(
                    context,
                    recoveryJob,
                    recoveryFolderHandle
                );

                log(
                    "RECOVERY HOLD ACTIVE: dedicated worker returned status " +
                    String(result && result.status || "unknown") +
                    ". Automatic duplicate launch remains disabled."
                );
            } catch (error) {
                // The launcher rejects on process-start failure. Permit a
                // later retry only when startup itself did not succeed.
                recoveryHandoffLaunchStarted = false;
                log(
                    "RECOVERY HOLD ACTIVE: dedicated project window failed " +
                    "to start: " + String(error && error.message || error)
                );
            }
        } finally {
            recoveryHandoffCheckInProgress = false;
        }

        return;
    }

    // Ordinary cloud queue polling retains its original single-request lock.
    if (pollInProgress) return;

    pollInProgress = true;

    try {
        if (activeJobId) return;

        const response = await request(context, "/extension/next");

        if (response.job) {
            await executeJob(context, response.job);
        }
    } finally {
        pollInProgress = false;
    }
}

async function startPolling(context) {
    const recoveryHoldActive = await isRecoveryHoldActive();
    const authorization = recoveryHoldActive
        ? await getTaskflowAuthorization()
        : null;

    if (recoveryHoldActive && !authorization) {
        log(
            "RECOVERY HOLD ACTIVE: polling was not started because no valid " +
            "two-ID TaskFlow authorization is available."
        );
        setStatus("$(pause) Kims Bot", "Recovery hold active; authorized retrieval unavailable.");
        return;
    }

    if (recoveryHoldActive) {
        log(
            "RECOVERY HOLD ACTIVE: event-driven retrieval enabled for the " +
            "authorized job only; execution UUID validation remains mandatory."
        );
    }

    if (isGeneratedProjectWorkspace()) {
        log("Polling disabled in generated project workspace.");
        return;
    }

    if (polling) return;

    polling = true;
    setStatus("$(sync~spin) Kims Bot", "Waiting for project-ready events.");
    log("Event-driven job handoff started; periodic recovery checks remain enabled.");

    const run = async () => {
        if (!polling) return;

        try {
            // First check catches a job prepared before this extension began
            // waiting for its next event.
            await pollOnce(context);

            if (!polling) return;

            const event = await request(
                context,
                `/extension/wait?revision=${eventRevision}`
            );

            if (
                event &&
                Number.isSafeInteger(event.revision) &&
                event.revision >= eventRevision
            ) {
                eventRevision = event.revision;
            }

            // The endpoint wakes when a job is prepared or its lifecycle
            // changes. /extension/next remains the authoritative handoff.
            await pollOnce(context);

        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            log(`Event wait/recovery check failed: ${message}`);

            if (message.includes("not connected") || message.includes("401")) {
                stopPolling();
                setStatus("$(debug-disconnect) Kims Bot", "Reconnect the local agent.");
                return;
            }

            // If long polling is unavailable, retry using the configured
            // interval rather than stopping the agent.
            if (polling) {
                pollTimer = setTimeout(run, pollInterval());
            }
            return;
        }

        if (polling) {
            // A periodic queue check also recovers from missed notifications.
            pollTimer = setTimeout(run, pollInterval());
        }
    };

    run();
}

function stopPolling() {
    polling = false;

    if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
    }

    setStatus("$(debug-pause) Kims Bot", "Job polling is stopped.");
    log("Job polling stopped.");
}

async function showStatus(context) {
    const token = await credential(context);

    if (!token) {
        vscode.window.showInformationMessage(
            "Kims Bot is not connected. Run Kims Bot: Connect Local Agent."
        );
        return;
    }

    try {
        const health = await request(context, "/extension/health");
        vscode.window.showInformationMessage(
            health.authenticated
                ? "Kims Bot local agent is connected."
                : "Kims Bot authentication is unavailable."
        );
    } catch (error) {
        log(
            `Status check could not reach the local agent: ` +
            `${error instanceof Error ? error.message : String(error)}`
        );
        vscode.window.showInformationMessage(
            "Kims Bot could not reach the local agent. See the Kims Bot output for details."
        );
    }
}


function redactCompletionSecrets(value) {
    return String(value || "")
        .replace(
            /((?:api[_-]?key|secret|token|password)\s*[:=]\s*['"])[^'"]{8,}(['"])/gi,
            "$1[REDACTED]$2"
        )
        .replace(/Bearer\s+[A-Za-z0-9._~+/-]{16,}/gi, "Bearer [REDACTED]")
        .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]")
        .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[REDACTED]")
        .replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g, "[REDACTED]");
}

function getCompletionContext(document, position) {
    const cursorOffset = document.offsetAt(position);
    const prefixStart = Math.max(0, cursorOffset - 12000);
    const lastLineNumber = document.lineCount - 1;
    const lastLine = document.lineAt(lastLineNumber);
    const documentLength = document.offsetAt(
        new vscode.Position(lastLineNumber, lastLine.text.length)
    );
    const suffixEnd = Math.min(documentLength, cursorOffset + 2000);

    const prefix = document.getText(new vscode.Range(
        document.positionAt(prefixStart),
        position
    ));
    const suffix = document.getText(new vscode.Range(
        position,
        document.positionAt(suffixEnd)
    ));

    if (prefix.trim().length < 2) return null;

    return {
        language: document.languageId,
        prefix: redactCompletionSecrets(prefix),
        suffix: redactCompletionSecrets(suffix)
    };
}

function waitForCompletionDelay(token, milliseconds) {
    return new Promise(resolve => {
        if (token.isCancellationRequested) {
            resolve(false);
            return;
        }

        const timer = setTimeout(() => {
            subscription.dispose();
            resolve(!token.isCancellationRequested);
        }, milliseconds);

        const subscription = token.onCancellationRequested(() => {
            clearTimeout(timer);
            subscription.dispose();
            resolve(false);
        });
    });
}

function registerAiCodeCompletions(context) {
    const selector = [
        { scheme: "file" },
        { scheme: "untitled" }
    ];

    const inlineProvider = vscode.languages.registerInlineCompletionItemProvider(
        selector,
        {
            async provideInlineCompletionItems(document, position, _context, token) {
                const codeContext = getCompletionContext(document, position);
                if (!codeContext) return [];

                const ready = await waitForCompletionDelay(token, 350);
                if (!ready) return [];

                try {
                    const result = await request(
                        context,
                        "/extension/completions",
                        {
                            method: "POST",
                            body: JSON.stringify({
                                ...codeContext,
                                mode: "inline",
                                trigger: "typing"
                            })
                        }
                    );

                    if (token.isCancellationRequested || !result.text) return [];

                    return [
                        new vscode.InlineCompletionItem(
                            result.text,
                            new vscode.Range(position, position)
                        )
                    ];
                } catch (error) {
                    if (!token.isCancellationRequested) {
                        log(`Inline AI completion unavailable: ${error.message}`);
                    }
                    return [];
                }
            }
        }
    );

    const listProvider = vscode.languages.registerCompletionItemProvider(
        selector,
        {
            async provideCompletionItems(document, position, token) {
                const codeContext = getCompletionContext(document, position);
                if (!codeContext) return [];

                const ready = await waitForCompletionDelay(token, 180);
                if (!ready) return [];

                try {
                    const result = await request(
                        context,
                        "/extension/completions",
                        {
                            method: "POST",
                            body: JSON.stringify({
                                ...codeContext,
                                mode: "list",
                                trigger: "dropdown"
                            })
                        }
                    );

                    if (token.isCancellationRequested) return [];

                    const wordRange = document.getWordRangeAtPosition(position);
                    const replacementRange = wordRange || new vscode.Range(position, position);

                    return (result.suggestions || []).slice(0, 5).map((suggestion, index) => {
                        const item = new vscode.CompletionItem(
                            suggestion.label,
                            vscode.CompletionItemKind.Snippet
                        );

                        item.insertText = suggestion.insertText || suggestion.insert_text;
                        item.detail = suggestion.detail || "Kims Bot AI";
                        item.range = replacementRange;
                        item.sortText = `0${index}`;
                        item.filterText = suggestion.label;
                        return item;
                    }).filter(item => typeof item.insertText === "string" && item.insertText.length > 0);
                } catch (error) {
                    if (!token.isCancellationRequested) {
                        log(`Dropdown AI completions unavailable: ${error.message}`);
                    }
                    return [];
                }
            }
        },
        ".",
        "(",
        ",",
        ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_"
    );

    context.subscriptions.push(inlineProvider, listProvider);
    log("AI inline and dropdown code-completion providers registered.");
}

function activate(context) {
    output = vscode.window.createOutputChannel("Kims Bot");
    statusBar = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Left,
        90
    );
    diagnosticCollection = vscode.languages.createDiagnosticCollection(
        DIAGNOSTIC_COLLECTION
    );

    statusBar.text = "$(debug-disconnect) Kims Bot";
    statusBar.command = "kimsbot.status";
    statusBar.show();

    context.subscriptions.push(output, statusBar, diagnosticCollection);

    registerAiCodeCompletions(context);

    resumeProjectCleanup(context).catch(error => log(`Cleanup recovery error: ${error.message}`));

    context.subscriptions.push(
        vscode.commands.registerCommand(
            "kimsbot.connect",
            () => connect(context).catch(error =>
                log(`Connection command failed: ${error.message}`)
            )
        ),
        vscode.commands.registerCommand(
            "kimsbot.disconnect",
            () => disconnect(context)
        ),
        vscode.commands.registerCommand(
            "kimsbot.start",
            async () => {
                try {
                    await request(context, "/extension/health");
                    startPolling(context);
                } catch (error) {
                    log(`Could not start job polling: ${error.message}`);
                    vscode.window.showInformationMessage(
                        "Kims Bot could not start. Check the Kims Bot output for details."
                    );
                }
            }
        ),
        vscode.commands.registerCommand(
            "kimsbot.stop",
            () => stopPolling()
        ),
        vscode.commands.registerCommand(
            "kimsbot.status",
            () => showStatus(context)
        ),
        vscode.commands.registerCommand(
            "kimsbot.writerSelfTest",
            () => runWriterSelfTest().catch(error => {
                log(`[WRITER SELF-TEST] FAILED: ${error.message}`);
                vscode.window.showErrorMessage(
                    `Kims Bot writer self-test failed: ${error.message}`
                );
            })
        )
    );

    credential(context).then(async token => {
        if (isGeneratedProjectWorkspace()) {
            log("Generated project window detected. Queue polling remains disabled here.");

            // SecretStorage can become available to a newly launched VS Code
            // window slightly later than extension activation. Retry securely
            // instead of abandoning the authorized handoff on the first miss.
            token = await credential(context);

            if (!token) {
                log(
                    "PROJECT HANDOFF WAITING: extension credential is not " +
                    "available yet. Preserving the handoff and retrying."
                );

                const credentialDeadline = Date.now() + 120000;

                while (!token && Date.now() < credentialDeadline) {
                    await new Promise(resolve => setTimeout(resolve, 1000));
                    token = await credential(context);
                }
            }

            if (!token) {
                log(
                    "PROJECT HANDOFF PAUSED: credential was not available " +
                    "after 120 seconds. The authorized handoff remains preserved."
                );
                return;
            }

            log("PROJECT HANDOFF AUTHENTICATED: secure extension credential acquired.");
            startHeartbeat(context);
            await resumeGeneratedProjectJob(context);
            return;
        }

        if (!token) return;

        request(context, "/extension/health")
            .then(() => {
                startHeartbeat(context);
                startPolling(context);
            })
            .catch(error => log(`Agent not available: ${error.message}`));
    }).catch(error => {
        if (isGeneratedProjectWorkspace()) {
            reportWorkerStartupFailure(error).catch(reportError => {
                log(`Could not report dedicated worker startup failure: ${reportError.message}`);
            });
            return;
        }

        log(`Extension startup authentication check failed: ${error.message}`);
    });

    log("Kims Bot VS Code extension activated.");
}

function deactivate() {
    stopPolling();
    stopHeartbeat();
    releaseKeepAwake();
}

module.exports = {activate, deactivate};
