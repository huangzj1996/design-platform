import { addAbortListener } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import spawn from 'cross-spawn';
import type { AgentProgress } from '../electron-preload/contract';
import { codexEnvironment } from './codex-environment';
import { terminateCodexTree } from './codex-process-tree';

const errors = {
  setup: '无法准备本地 Codex，请检查模型配置和认证文件',
  startup: '无法启动本地 Codex，请检查是否已安装',
  execution: '本地 Codex 运行失败，请检查模型服务与登录状态',
  jsonl: '无法读取本地 Codex 的运行事件',
  output: '本地 Codex 没有返回公开回复',
  cancelled: '本地 Codex 已停止',
  termination: '无法结束本轮 Codex 进程',
  cleanup: '无法清理本轮 Codex 临时文件',
};

export class CodexProviderError extends Error {
  constructor(readonly stage: keyof typeof errors) {
    super(errors[stage]);
    this.name = 'CodexProviderError';
  }
}

export interface DesignCodexRequest {
  prompt: string;
  address: string;
  token: string;
  signal: AbortSignal;
  resolveProxy?(url: string): Promise<string>;
  onActivity(): void;
  onFailure?(error: CodexProviderError): void;
  onProgress(event: Pick<AgentProgress, 'type' | 'text'>): void;
}

type Environment = Awaited<ReturnType<typeof codexEnvironment>>;

function progress(
  line: string,
  request: DesignCodexRequest,
  redact: Environment['redact'],
) {
  const event: unknown = JSON.parse(line);
  if (
    !event ||
    typeof event !== 'object' ||
    !('type' in event) ||
    typeof event.type !== 'string'
  ) {
    throw new CodexProviderError('jsonl');
  }
  request.onActivity();
  if (event.type === 'turn.failed') return false;
  if (event.type === 'turn.started') {
    request.onProgress({ type: 'phase', text: '等待模型响应' });
  } else if (
    event.type === 'error' &&
    'message' in event &&
    typeof event.message === 'string' &&
    /^Reconnecting\b/i.test(event.message)
  ) {
    request.onProgress({ type: 'phase', text: '正在重新连接模型' });
  }
  if (event.type !== 'item.started' && event.type !== 'item.completed') return;
  if (!('item' in event)) return;
  const item = event.item;
  if (!item || typeof item !== 'object' || !('type' in item)) return;
  if (
    item.type === 'mcp_tool_call' &&
    'server' in item &&
    item.server === 'design' &&
    'tool' in item &&
    typeof item.tool === 'string'
  ) {
    if (event.type === 'item.started') {
      request.onProgress({ type: 'tool', text: redact(item.tool) });
    } else if ('status' in item && item.status === 'failed') {
      request.onProgress({
        type: 'error',
        text: redact(item.tool) + ' 调用失败',
      });
    }
  } else if (
    item.type === 'agent_message' &&
    event.type === 'item.completed' &&
    'text' in item &&
    typeof item.text === 'string'
  ) {
    request.onProgress({ type: 'message', text: redact(item.text) });
  }
}

async function executeCodex(
  request: DesignCodexRequest,
  { env, cwd, output, redact, skills }: Environment,
) {
  const launchedAt = Date.now();
  const child = spawn(
    'codex',
    [
      'exec',
      '--json',
      '--sandbox',
      'read-only',
      '--ephemeral',
      '--ignore-rules',
      '--strict-config',
      '--skip-git-repo-check',
      '--output-last-message',
      output,
      '-',
    ],
    {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    },
  );
  if (!child.stdin || !child.stdout) throw new CodexProviderError('startup');
  let failure: CodexProviderError | undefined;
  let termination: Promise<void> | undefined;
  function terminate() {
    if (child.pid === undefined || termination) return;
    termination = terminateCodexTree(child.pid, launchedAt).catch(() => {
      child.kill('SIGKILL');
      failure ??= new CodexProviderError('termination');
    });
  }
  function fail(stage: keyof typeof errors) {
    if (request.signal.aborted || failure) return;
    failure = new CodexProviderError(stage);
    request.onFailure?.(failure);
    terminate();
  }
  const closed = Promise.withResolvers<number | null>();
  child.once('close', closed.resolve);
  child.once('exit', (code) => {
    if (code !== 0) fail('execution');
  });
  child.on('error', () => fail('startup'));
  child.stdin.on('error', () => fail('execution'));
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('error', () => fail('jsonl'));
  lines.on('line', (line) => {
    if (request.signal.aborted || !line.trim() || failure) return;
    try {
      if (progress(line, request, redact) === false) fail('execution');
    } catch {
      fail('jsonl');
    }
  });

  const abort = addAbortListener(request.signal, terminate);
  try {
    const references = skills.map((name) => '$' + name).join(' ');
    child.stdin.end(
      (references ? references + '\n' : '') + redact(request.prompt),
      'utf8',
    );
    const code = await closed.promise;
    await termination;
    if (failure) throw failure;
    if (request.signal.aborted) throw new CodexProviderError('cancelled');
    if (code !== 0) throw new CodexProviderError('execution');
    const reply = await readFile(output, 'utf8').catch(() => '');
    if (!reply.trim()) throw new CodexProviderError('output');
    return redact(reply.trim());
  } finally {
    abort[Symbol.dispose]();
    lines.close();
  }
}

export async function runDesignCodex(
  request: DesignCodexRequest,
): Promise<string> {
  if (request.signal.aborted) throw new CodexProviderError('cancelled');
  let directory: string | undefined;
  try {
    directory = await mkdtemp(path.join(tmpdir(), 'design-ai-codex-'));
    const environment = await codexEnvironment(
      directory,
      request.address,
      request.token,
      request.signal,
      request.resolveProxy,
    );
    if (request.signal.aborted) throw new CodexProviderError('cancelled');
    const reply = await executeCodex(request, environment);
    if (request.signal.aborted) throw new CodexProviderError('cancelled');
    return reply;
  } catch (error) {
    if (error instanceof CodexProviderError) throw error;
    if (request.signal.aborted) throw new CodexProviderError('cancelled');
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      throw new CodexProviderError('startup');
    throw new CodexProviderError('setup');
  } finally {
    if (directory) {
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 3,
      }).catch(() => {
        throw new CodexProviderError('cleanup');
      });
    }
  }
}
