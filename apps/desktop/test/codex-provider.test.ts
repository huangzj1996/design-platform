import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { parse } from 'smol-toml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  runDesignCodex,
  type DesignCodexRequest,
} from '../src/electron-main/codex-provider';

// cspell:ignore smol unstub

const fake = vi.hoisted(() => vi.fn());
vi.mock('cross-spawn', () => ({ default: fake }));

let home: string;
const request: DesignCodexRequest = {
  address: 'http://127.0.0.1:1234/mcp',
  token: 'temporary-design-credential',
  signal: new AbortController().signal,
  prompt: '查询布局',
  onActivity: vi.fn(),
  onProgress: vi.fn(),
};

const fixture = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const home=process.env.CODEX_HOME;
const args=process.argv.slice(1);
const output=args[args.indexOf('--output-last-message')+1];
const input=fs.readFileSync(0,'utf8');
const prompt=input.slice(input.indexOf('\n')+1);
const skill=fs.readFileSync(path.join(home,'skills/design/SKILL.md'),'utf8');
const review=fs.readFileSync(path.join(home,'skills/design-review/SKILL.md'),'utf8');
function emit(item) {console.log(JSON.stringify(item));}
const token=process.env.DESIGN_MCP_TOKEN;
const key=process.env.CODEX_API_KEY || Object.entries(process.env).find(([k])=>k.startsWith('DESIGN_PROVIDER_'))?.[1];
if(prompt==='失败'){
  process.stderr.write(token + key);
  emit({type:'turn.failed',error:{message:token + key}});
  process.exitCode=1;
} else if(prompt==='损坏') {
  console.log(token);
} else {
  emit({type:'thread.started'});
  emit({type:'turn.started'});
  if(prompt==='重连') emit({type:'error',message:'Reconnecting... 1/5 '+token});
  emit({type:'item.started',item:{type:'mcp_tool_call',server:'design',tool:'get_schema',arguments:{token}}});
  emit({type:'item.completed',item:{type:'agent_message',text:'查询中 '+token+' '+key}});
  fs.writeFileSync(output,JSON.stringify({
    config: fs.readFileSync(path.join(home,'config.toml'),'utf8'),
    cwd:process.cwd(),home,args,prompt:input,token,key,skill,review,
    other:process.env.UNRELATED_CREDENTIAL,
    auth:fs.existsSync(path.join(home,'auth.json')),
  }));
  emit({type:'turn.completed'});
}
`;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'codex-provider-test-'));
  vi.stubEnv('CODEX_HOME', home);
  vi.stubEnv('UNRELATED_CREDENTIAL', 'unrelated');
  vi.stubEnv('CODEX_API_KEY', 'model-credential');
  vi.stubEnv('HTTPS_PROXY', undefined);
  vi.stubEnv('ALL_PROXY', undefined);
  vi.stubEnv('NO_PROXY', 'example.test');
  await writeFile(path.join(home, 'config.toml'), 'model="design-test"');
  vi.clearAllMocks();
  fake.mockImplementation((_bin, args, options) =>
    spawn(process.execPath, ['-e', fixture, '--', ...args], options),
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

it('uses the system proxy for ChatGPT while keeping local MCP traffic direct', async () => {
  vi.stubEnv('CODEX_API_KEY', undefined);
  vi.stubEnv('OPENAI_API_KEY', undefined);
  await writeFile(
    path.join(home, 'auth.json'),
    JSON.stringify({ tokens: { access_token: 'auth-credential' } }),
  );
  const resolveProxy = vi.fn(async () => 'PROXY 127.0.0.1:8123');
  await runDesignCodex({ ...request, resolveProxy });
  const { env } = fake.mock.calls[0][2];
  expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:8123');
  expect(resolveProxy).toHaveBeenCalledWith(
    expect.stringMatching(/^https:\/\/chatgpt\.com\//),
  );
  expect(env.NO_PROXY.split(',')).toEqual(
    expect.arrayContaining(['example.test', '127.0.0.1', 'localhost']),
  );
  expect(process.env.HTTPS_PROXY).toBeUndefined();
});

it('honors an explicit proxy and the selected provider’s direct route', async () => {
  const resolveProxy = vi.fn(async () => 'DIRECT');
  vi.stubEnv('HTTPS_PROXY', 'http://localhost:9000');
  await runDesignCodex({ ...request, resolveProxy });
  expect(fake.mock.calls[0][2].env.HTTPS_PROXY).toBe('http://localhost:9000');
  expect(resolveProxy).not.toHaveBeenCalled();
  vi.stubEnv('HTTPS_PROXY', undefined);
  await writeFile(
    path.join(home, 'config.toml'),
    'model="design-test"\nmodel_provider="custom"\n[model_providers.custom]\nbase_url="https://model.example.test/v1"',
  );
  await runDesignCodex({ ...request, resolveProxy });
  expect(resolveProxy).toHaveBeenCalledWith('https://model.example.test/v1');
  expect(fake.mock.calls[1][2].env.HTTPS_PROXY).toBeUndefined();
});

it('reports model waiting and reconnecting without exposing raw errors', async () => {
  await runDesignCodex({ ...request, prompt: '重连' });
  expect(request.onProgress).toHaveBeenCalledWith({
    type: 'phase',
    text: '等待模型响应',
  });
  expect(request.onProgress).toHaveBeenCalledWith({
    type: 'phase',
    text: '正在重新连接模型',
  });
  expect(
    JSON.stringify(vi.mocked(request.onProgress).mock.calls),
  ).not.toContain(request.token);
});

it('cancels without waiting for a stalled proxy lookup or starting Codex', async () => {
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  const lookup = Promise.withResolvers<string>();
  const run = runDesignCodex({
    ...request,
    signal: controller.signal,
    resolveProxy() {
      entered.resolve();
      return lookup.promise;
    },
  }).catch((error: unknown) => error);
  await entered.promise;
  controller.abort();
  try {
    const outcome = await Promise.race([
      run,
      new Promise((resolve) => setTimeout(() => resolve('still waiting'), 500)),
    ]);
    expect(outcome).toMatchObject({ stage: 'cancelled' });
    expect(fake).not.toHaveBeenCalled();
  } finally {
    lookup.resolve('DIRECT');
    await run;
  }
});

it('starts fresh sessions and exposes only public, credential-free model and tool events', async () => {
  const config = [
    'model="design-model"',
    'model_reasoning_effort="medium"',
    'notify=["other-command"]',
    'web_search="live"',
    '[features]',
    'shell_tool=true',
    '[mcp_servers.other]',
    'url="https://other.invalid"',
  ].join('\n');
  await writeFile(path.join(home, 'config.toml'), config);
  await writeFile(
    path.join(home, 'auth.json'),
    JSON.stringify({ tokens: { access_token: 'auth-credential' } }),
  );
  const first = JSON.parse(
    await runDesignCodex({ ...request, prompt: '查询布局 auth-credential' }),
  );
  const next = JSON.parse(await runDesignCodex(request));
  expect(first.home).not.toEqual(next.home);
  expect(first.cwd).not.toEqual(next.cwd);
  expect(first.prompt).toBe('$design $design-review\n查询布局 [已隐藏]');
  expect(next.prompt).toBe('$design $design-review\n查询布局');
  for (const run of [first, next]) {
    expect(run.skill).toContain('Design for the next edit');
    expect(run.review).toContain('Verify the design on the canvas');
    await expect(stat(path.dirname(run.home))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  }
  expect(first.auth).toBe(true);
  expect(first.args).toEqual(
    expect.arrayContaining([
      'exec',
      '--sandbox',
      'read-only',
      '--json',
      '--ephemeral',
    ]),
  );
  expect(first.args).not.toContain('resume');
  expect(first.other).toBeUndefined();
  expect(first.token).toBe('[已隐藏]');
  expect(first.key).toBe('[已隐藏]');
  const settings = parse(first.config);
  expect(settings).toMatchObject({
    model: 'design-model',
    model_reasoning_effort: 'medium',
    approval_policy: 'never',
    web_search: 'disabled',
    features: {
      shell_tool: false,
      unified_exec: false,
      view_image: false,
      plugins: false,
    },
    mcp_servers: {
      design: { url: request.address, default_tools_approval_mode: 'approve' },
    },
  });
  expect(settings).not.toHaveProperty('notify');
  expect(settings.mcp_servers).not.toHaveProperty('other');
  expect(request.onActivity).toHaveBeenCalled();
  expect(request.onProgress).toHaveBeenCalledWith({
    type: 'tool',
    text: 'get_schema',
  });
  expect(request.onProgress).toHaveBeenCalledWith({
    type: 'message',
    text: '查询中 [已隐藏] [已隐藏]',
  });
  expect(await readFile(path.join(home, 'config.toml'), 'utf8')).toBe(config);
});

it('forwards the selected provider and its authentication, excluding other providers', async () => {
  vi.stubEnv('CURRENT_API_KEY', 'selected-credential');
  const config = [
    'model="design-test"',
    'model_provider="current"',
    '[model_providers.current]',
    'name="Current"',
    'env_key="CURRENT_API_KEY"',
    'base_url="https://current.invalid"',
    '[model_providers.other]',
    'name="Other"',
  ].join('\n');
  await writeFile(path.join(home, 'config.toml'), config);
  await writeFile(path.join(home, 'auth.json'), '{}');
  const result = JSON.parse(await runDesignCodex(request));
  expect(result.auth).toBe(false);
  expect(result.key).toBe('[已隐藏]');
  expect(parse(result.config).model_providers).toEqual({
    current: {
      name: 'Current',
      env_key: expect.any(String),
      base_url: 'https://current.invalid',
    },
  });
  expect(fake.mock.calls[0][2].env.CODEX_API_KEY).toBeUndefined();
});

it('classifies missing CLI, invalid JSONL and failed turns without disclosing process diagnostics', async () => {
  fake.mockImplementationOnce((_bin, _args, options) =>
    spawn(path.join(home, 'missing'), [], options),
  );
  await expect(runDesignCodex(request)).rejects.toMatchObject({
    stage: 'startup',
  });
  await expect(
    runDesignCodex({ ...request, prompt: '损坏' }),
  ).rejects.toMatchObject({ stage: 'jsonl' });
  await expect(
    runDesignCodex({ ...request, prompt: '失败' }),
  ).rejects.toMatchObject({
    stage: 'execution',
    message: expect.not.stringMatching(/credential/),
  });
  expect(request.onProgress).not.toHaveBeenCalled();
  for (const [, , options] of fake.mock.calls) {
    await expect(
      stat(path.dirname(options.env.CODEX_HOME)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  }
});

it('preserves design dimensions while hiding overlapping credentials', async () => {
  vi.stubEnv('CURRENT_API_KEY', 'fake1key');
  vi.stubEnv('PROVIDER_VERSION', '1');
  await writeFile(
    path.join(home, 'config.toml'),
    [
      'model="design-test"',
      'model_provider="current"',
      '[model_providers.current]',
      'name="Current"',
      'env_key="CURRENT_API_KEY"',
      'query_params={v="1",token="fake"}',
      'http_headers={Accept="application/json"}',
      'env_http_headers={Version="PROVIDER_VERSION"}',
    ].join('\n'),
  );
  const prompt =
    'Set button1 width to 120; {"width":120}; fake1key; fake; application/json';
  const result = JSON.parse(await runDesignCodex({ ...request, prompt }));
  expect(result.prompt).toBe(
    '$design $design-review\nSet button1 width to 120; {"width":120}; [已隐藏]; [已隐藏]; application/json',
  );
  expect(result.key).toBe('[已隐藏]');
  expect(request.onProgress).toHaveBeenCalledWith({
    type: 'message',
    text: '查询中 [已隐藏] [已隐藏]',
  });
});

it.each(['turn.failed', 'exit'])(
  'reports %s before stdout closes',
  async (failure) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
    });
    fake.mockReturnValueOnce(child);
    const stages: string[] = [];
    const input = {
      ...request,
      onFailure(error: { stage: string }) {
        stages.push(error.stage);
      },
    };
    const started = new Promise<void>((resolve) =>
      child.stdin.once('finish', resolve),
    );
    const run = runDesignCodex(input);
    await started;
    if (failure === 'turn.failed')
      child.stdout.write('{"type":"turn.failed"}\n');
    else child.emit('exit', 1, null);
    child.stdout.write(
      '{"type":"item.completed","item":{"type":"agent_message","text":"late"}}\n',
    );
    const beforeClose = stages.slice();
    child.stdout.end();
    child.emit('close', 1, null);
    await expect(run).rejects.toMatchObject({ stage: 'execution' });
    expect(beforeClose).toEqual(['execution']);
    expect(stages).toEqual(['execution']);
    expect(request.onProgress).not.toHaveBeenCalled();
  },
);
