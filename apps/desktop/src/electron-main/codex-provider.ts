import { addAbortListener } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import Ajv, { type ValidateFunction } from 'ajv';
import spawn from 'cross-spawn';
import { terminateCodexTree } from './codex-process-tree';
import { errorMessage } from './error-message';

type CodexErrorStage =
  | 'schema'
  | 'setup'
  | 'startup'
  | 'permission'
  | 'execution'
  | 'jsonl'
  | 'event-handler'
  | 'missing-output'
  | 'invalid-output'
  | 'validation'
  | 'cleanup'
  | 'cancelled'
  | 'termination';

export class CodexProviderError extends Error {
  constructor(
    readonly stage: CodexErrorStage,
    message: string,
    readonly stderr = '',
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'CodexProviderError';
  }
}

export interface CodexEvent extends Record<string, unknown> {
  type: string;
}

interface CodexRequest {
  prompt: string;
  cwd: string;
  schema: Record<string, unknown>;
  signal?: AbortSignal;
  onEvent?: (event: CodexEvent) => void;
}

interface CodexFiles {
  schemaPath: string;
  outputPath: string;
}

interface CodexResult {
  value: unknown;
  stderr: string;
}

function parseEvent(line: string): CodexEvent {
  const event: unknown = JSON.parse(line);
  if (
    typeof event !== 'object' ||
    event === null ||
    !('type' in event) ||
    typeof event.type !== 'string'
  ) {
    throw new Error('Expected a Codex event with a string type');
  }
  return { ...event, type: event.type };
}

function compileSchema(schema: CodexRequest['schema']) {
  try {
    const json = JSON.stringify(schema);
    const snapshot: unknown = JSON.parse(json);
    if (
      typeof snapshot !== 'object' ||
      snapshot === null ||
      Array.isArray(snapshot)
    ) {
      throw new Error('Expected a JSON Schema object');
    }
    const ajv = new Ajv({ strictTypes: false });
    // Codex receives this exact JSON, so validate against its serialized form.
    const validate = ajv.compile<unknown>(snapshot);
    if ('$async' in validate) {
      throw new Error('Async schemas are unsupported');
    }
    return { json, validate };
  } catch (cause) {
    throw new CodexProviderError('schema', errorMessage(cause), '', { cause });
  }
}

function isPermissionFailure(message: string): boolean {
  return /\b(?:EACCES|EPERM|permission denied|operation not permitted|access is denied|forbidden|read-only file system)\b/i.test(
    message,
  );
}

function startupError(cause: unknown, stderr = '') {
  const message = errorMessage(cause);
  return new CodexProviderError(
    isPermissionFailure(message) ? 'permission' : 'startup',
    message,
    stderr,
    { cause },
  );
}

function cancellationError(signal: AbortSignal, stderr = '') {
  return new CodexProviderError(
    'cancelled',
    'Codex execution cancelled',
    stderr,
    {
      cause: signal.reason,
    },
  );
}

function startCodex(cwd: string, { schemaPath, outputPath }: CodexFiles) {
  try {
    return spawn(
      'codex',
      [
        'exec',
        '--json',
        '--sandbox',
        'read-only',
        '--ephemeral',
        '-c',
        'approval_policy="never"',
        '--skip-git-repo-check',
        '--output-schema',
        schemaPath,
        '--output-last-message',
        outputPath,
        '-',
      ],
      {
        cwd,
        stdio: 'pipe',
        windowsHide: true,
        // Give this execution its own POSIX process group, including descendants.
        detached: process.platform !== 'win32',
      },
    );
  } catch (cause) {
    throw startupError(cause);
  }
}

async function executeCodex(
  request: CodexRequest,
  files: CodexFiles,
  validate: ValidateFunction<unknown>,
) {
  const launchedAt = Date.now();
  const child = startCodex(request.cwd, files);
  const { stdin, stdout, stderr: errorOutput } = child;
  if (!stdin || !stdout || !errorOutput) {
    throw new CodexProviderError('startup', 'Codex streams were not piped');
  }
  let stderr = '';
  let processError: Error | undefined;
  let streamError:
    | { stage: 'jsonl' | 'event-handler' | 'execution'; cause: unknown }
    | undefined;
  let failureEvent = '';

  const onProcessError = (error: Error) => {
    processError = error;
  };
  child.on('error', onProcessError);
  const closed = Promise.withResolvers<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>();
  const onClose = (code: number | null, signal: NodeJS.Signals | null) =>
    closed.resolve({ code, signal });
  child.once('close', onClose);
  const lines = createInterface({ input: stdout, crlfDelay: Infinity });
  const onStderr = (chunk: string) => {
    stderr = (stderr + chunk).slice(-32_768);
  };
  const onStreamError = (cause: unknown) => {
    streamError ??= { stage: 'execution', cause };
  };
  const streams = [lines, errorOutput, stdin];
  errorOutput.setEncoding('utf8').on('data', onStderr);
  for (const stream of streams) {
    stream.on('error', onStreamError);
  }
  const onLine = (line: string) => {
    if (request.signal?.aborted || !line.trim() || streamError) return;

    let event: CodexEvent;
    try {
      event = parseEvent(line);
    } catch (cause) {
      streamError = { stage: 'jsonl', cause };
      return;
    }
    if (event.type === 'turn.failed') {
      const error = event.error;
      if (
        typeof error === 'object' &&
        error !== null &&
        'message' in error &&
        typeof error.message === 'string'
      ) {
        failureEvent = error.message;
      }
    } else if (event.type === 'error' && typeof event.message === 'string') {
      failureEvent = event.message;
    }
    try {
      request.onEvent?.(event);
    } catch (cause) {
      streamError = { stage: 'event-handler', cause };
    }
  };
  lines.on('line', onLine);
  const cancelled = Promise.withResolvers<never>();
  const { signal: abortSignal } = request;
  const abortListener =
    abortSignal &&
    addAbortListener(abortSignal, () => {
      const terminate =
        child.pid === undefined
          ? Promise.resolve()
          : terminateCodexTree(child.pid, launchedAt);
      void terminate.then(
        async () => {
          await closed.promise;
          cancelled.reject(cancellationError(abortSignal, stderr));
        },
        (cause: unknown) => {
          // Stop the direct child even if the tree operation failed.
          child.kill('SIGKILL');
          cancelled.reject(
            new CodexProviderError(
              'termination',
              `Could not terminate Codex: ${errorMessage(cause)}`,
              stderr,
              { cause },
            ),
          );
        },
      );
    });

  async function finish(exit: Awaited<typeof closed.promise>) {
    if (abortSignal?.aborted) return cancelled.promise;
    const { code, signal } = exit;
    if (processError) {
      throw startupError(processError, stderr);
    }
    // A broken event stream is a protocol failure even if the CLI also fails.
    if (streamError && (streamError.stage !== 'execution' || code === 0)) {
      throw new CodexProviderError(
        streamError.stage,
        errorMessage(streamError.cause),
        stderr,
        { cause: streamError.cause },
      );
    }
    if (code !== 0) {
      const diagnostic = stderr
        .split(/\r?\n/)
        .filter(
          (line) => !/^(?:\S+\s+)?WARN(?:ING)?(?:\s|:)/i.test(line.trim()),
        )
        .join('\n')
        .trim();
      const detail = failureEvent || diagnostic;
      const status = signal ? `signal ${signal}` : `code ${code}`;
      throw new CodexProviderError(
        isPermissionFailure(detail) ? 'permission' : 'execution',
        `Codex exited with ${status}${detail ? `: ${detail}` : ''}`,
        stderr,
      );
    }
    return readResult(files.outputPath, validate, stderr);
  }

  try {
    stdin.end(request.prompt, 'utf8');
    const result = await Promise.race([
      closed.promise.then(finish),
      cancelled.promise,
    ]);
    return abortSignal?.aborted ? await cancelled.promise : result;
  } catch (cause) {
    if (abortSignal?.aborted) return await cancelled.promise;
    throw cause;
  } finally {
    abortListener?.[Symbol.dispose]();
    lines.close();
    stdin.destroy();
    stdout.destroy();
    errorOutput.destroy();
    lines.off('line', onLine);
    errorOutput.off('data', onStderr);
    child.off('close', onClose);
    child.off('error', onProcessError);
    for (const stream of streams) {
      stream.off('error', onStreamError);
    }
  }
}

async function readResult(
  outputPath: string,
  validate: ValidateFunction<unknown>,
  stderr: string,
) {
  let output: string;
  try {
    output = await readFile(outputPath, 'utf8');
  } catch (cause) {
    const stage =
      typeof cause === 'object' &&
      cause !== null &&
      'code' in cause &&
      cause.code === 'ENOENT'
        ? 'missing-output'
        : isPermissionFailure(errorMessage(cause))
          ? 'permission'
          : 'invalid-output';
    throw new CodexProviderError(stage, errorMessage(cause), stderr, { cause });
  }
  if (!output.trim()) {
    throw new CodexProviderError(
      'missing-output',
      'Codex returned an empty final reply',
      stderr,
    );
  }

  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch (cause) {
    throw new CodexProviderError(
      'invalid-output',
      errorMessage(cause),
      stderr,
      { cause },
    );
  }
  if (!validate(value)) {
    const details = validate.errors
      ?.map(({ instancePath, message }) => `${instancePath || '/'} ${message}`)
      .join(', ');
    throw new CodexProviderError(
      'validation',
      `Final reply violates the output schema: ${details}`,
      stderr,
    );
  }
  return { value, stderr };
}

/** Runs the configured local Codex CLI and returns its schema-validated final reply. */
export async function runCodex(request: CodexRequest): Promise<CodexResult> {
  const { signal } = request;
  if (signal?.aborted) throw cancellationError(signal);
  const { json, validate } = compileSchema(request.schema);
  let directory: string;
  try {
    directory = await mkdtemp(path.join(tmpdir(), 'design-ai-codex-'));
  } catch (cause) {
    if (signal?.aborted) throw cancellationError(signal);
    throw new CodexProviderError('setup', errorMessage(cause), '', { cause });
  }

  let outcome: { value: CodexResult } | { error: unknown };
  try {
    const files = {
      schemaPath: path.join(directory, 'schema.json'),
      outputPath: path.join(directory, 'reply.json'),
    };
    try {
      await writeFile(files.schemaPath, json);
    } catch (cause) {
      if (signal?.aborted) throw cancellationError(signal);
      throw new CodexProviderError('setup', errorMessage(cause), '', { cause });
    }

    if (signal?.aborted) throw cancellationError(signal);
    outcome = { value: await executeCodex(request, files, validate) };
  } catch (error) {
    outcome = { error };
  }

  try {
    await rm(directory, { recursive: true, force: true });
  } catch (cause) {
    const failure = 'error' in outcome ? outcome.error : undefined;
    if (failure instanceof CodexProviderError) {
      throw new CodexProviderError(
        failure.stage === 'cancelled' ? 'cleanup' : failure.stage,
        `${failure.message}; temporary file cleanup also failed: ${errorMessage(cause)}`,
        failure.stderr,
        { cause: new AggregateError([failure, cause]) },
      );
    }
    throw new CodexProviderError('cleanup', errorMessage(cause), '', { cause });
  }

  if ('error' in outcome) throw outcome.error;
  return outcome.value;
}
