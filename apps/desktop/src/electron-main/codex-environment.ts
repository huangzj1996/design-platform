import { once } from 'node:events';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { aborted } from 'node:util';
import spawn from 'cross-spawn';
import { parse, stringify, type TomlTable } from 'smol-toml';
import { designSkills } from './design-skills.mjs';

// cspell:ignore smol PATHEXT

declare const DESIGN_AI_PLAYWRIGHT: boolean;

async function optionalFile(file: string) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

function table(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function pick(source: Record<string, unknown>, fields: string[]) {
  return Object.fromEntries(
    fields
      .filter((key) => Object.hasOwn(source, key))
      .map((key) => [key, source[key]]),
  );
}

function credentialField(name: string) {
  return /(?:authorization|auth|token|key|secret|password|signature|cookie|credential)$/i.test(
    name,
  );
}

async function bundledModels(
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  const child = spawn('codex', ['debug', 'models', '--bundled'], {
    cwd,
    env,
    signal,
    timeout: 5000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let data = '';
  child.stdout?.setEncoding('utf8').on('data', (chunk) => {
    data += chunk;
  });
  const [code] = await once(child, 'close');
  if (code !== 0) throw new Error('无法读取本地 Codex 模型列表');
  return data;
}

// Some model catalogs add apply_patch and code execution independently of shell_tool.
async function isolateModel(
  userHome: string,
  home: string,
  config: TomlTable,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  const cache = await optionalFile(path.join(userHome, 'models_cache.json'));
  const configured =
    typeof config.model === 'string' ? config.model : undefined;
  const catalog: unknown = JSON.parse(
    cache || (configured ? '{}' : await bundledModels(home, env, signal)),
  );
  const models: unknown[] =
    table(catalog) && Array.isArray(catalog.models) ? catalog.models : [];
  const model = models
    .filter(table)
    .find((item) =>
      configured ? item.slug === configured : item.visibility === 'list',
    );
  const slug = configured ?? model?.slug;
  if (typeof slug !== 'string') throw new Error('未找到当前模型');
  const file = path.join(home, 'model.json');
  const selected = {
    ...(model ?? {
      slug,
      display_name: slug,
      supported_reasoning_levels: [],
      visibility: 'list',
      supported_in_api: true,
      support_verbosity: false,
      priority: 1,
      base_instructions: '',
      truncation_policy: { mode: 'tokens', limit: 10000 },
    }),
    tool_mode: 'native',
    shell_type: 'disabled',
    node_repl_disabled: true,
    supports_search_tool: false,
    apply_patch_tool_type: null,
    experimental_supported_tools: [],
  };
  await writeFile(file, JSON.stringify({ models: [selected] }));
  config.model_catalog_json = file;
}

type ResolveProxy = (url: string) => Promise<string>;

async function configureProxy(
  env: NodeJS.ProcessEnv,
  endpoint: unknown,
  signal: AbortSignal,
  resolveProxy?: ResolveProxy,
) {
  env.NO_PROXY = [env.NO_PROXY, '127.0.0.1', 'localhost']
    .filter(Boolean)
    .join(',');
  if (!resolveProxy || env.HTTPS_PROXY || env.ALL_PROXY) return;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://')) return;

  // Codex's WebSocket transport needs an explicit proxy even when HTTP uses the system proxy.
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
  const route = await Promise.race([
    resolveProxy(endpoint).catch(() => ''),
    aborted(deadline, env),
  ]);
  if (!route) return;
  const first = route.split(';', 1)[0].trim();
  const match = /^(PROXY|HTTPS) (\[[\da-f:]+\]|[\w.-]+):(\d{1,5})$/i.exec(
    first,
  );
  if (!match) return;
  const [, kind, host, port] = match;
  if (Number(port) < 1 || Number(port) > 65535) return;
  env.HTTPS_PROXY =
    (kind.toUpperCase() === 'HTTPS' ? 'https' : 'http') +
    '://' +
    host +
    ':' +
    port;
}

export async function codexEnvironment(
  directory: string,
  address: string,
  token: string,
  signal: AbortSignal,
  resolveProxy?: ResolveProxy,
) {
  const userHome = process.env.CODEX_HOME || path.join(homedir(), '.codex');
  const source = parse(await optionalFile(path.join(userHome, 'config.toml')));
  const cwd = path.join(directory, 'work');
  const home = path.join(directory, 'codex');
  await mkdir(cwd);
  await mkdir(home);
  const withDesign =
    typeof DESIGN_AI_PLAYWRIGHT === 'undefined' ||
    process.env.DESIGN_AI_WITHOUT_DESIGN !== '1';
  const skills = withDesign ? designSkills : [];
  for (const name of skills) {
    const skill = path.join(home, 'skills', name);
    await mkdir(skill, { recursive: true });
    await copyFile(
      path.join(__dirname, name, 'SKILL.md'),
      path.join(skill, 'SKILL.md'),
    );
  }
  const env: NodeJS.ProcessEnv = {
    ...pick(process.env, [
      'PATH',
      'PATHEXT',
      'SystemRoot',
      'ComSpec',
      'TEMP',
      'TMP',
      'TMPDIR',
      'LANG',
      'LC_ALL',
      'HTTPS_PROXY',
      'HTTP_PROXY',
      'ALL_PROXY',
      'NO_PROXY',
      'SSL_CERT_FILE',
    ]),
    HOME: directory,
    USERPROFILE: directory,
    CODEX_HOME: home,
  };
  const secrets = new Set([token]);
  function secret(value: unknown) {
    if (typeof value !== 'string' || !value) return;
    secrets.add(value);
    const credential = /^(?:Bearer|Basic)\s+(\S+)$/i.exec(value)?.[1];
    if (credential) secrets.add(credential);
  }
  function credentials(fields: unknown) {
    if (!table(fields)) return;
    for (const [name, value] of Object.entries(fields)) {
      if (credentialField(name)) secret(value);
    }
  }
  const config: TomlTable = {
    ...pick(source, [
      'model',
      'model_provider',
      'model_reasoning_effort',
      'model_reasoning_summary',
      'model_verbosity',
      'model_context_window',
      'model_auto_compact_token_limit',
      'service_tier',
      'openai_base_url',
    ]),
    approval_policy: 'never',
    web_search: 'disabled',
    agents: { enabled: false },
    features: {
      shell_tool: false,
      unified_exec: false,
      view_image: false,
      apps: false,
      browser_use: false,
      computer_use: false,
      image_generation: false,
      plugins: false,
      hooks: false,
      goals: false,
    },
    mcp_servers: {
      design: {
        url: address,
        bearer_token_env_var: 'DESIGN_MCP_TOKEN',
        http_headers: { 'X-Design-Screenshot-Format': 'content' },
        default_tools_approval_mode: 'approve',
        required: true,
      },
    },
  };

  await isolateModel(userHome, home, config, env, signal);
  env.DESIGN_MCP_TOKEN = token;
  env.DESIGN_MCP_ADDRESS = address;
  const name = source.model_provider;
  const provider =
    typeof name === 'string' && table(source.model_providers)
      ? source.model_providers[name]
      : undefined;
  if (typeof name === 'string' && table(provider)) {
    const selected = pick(provider, [
      'name',
      'base_url',
      'wire_api',
      'requires_openai_auth',
      'supports_websockets',
      'experimental_bearer_token',
      'http_headers',
      'query_params',
      'request_max_retries',
      'stream_max_retries',
      'stream_idle_timeout_ms',
    ]);
    secret(selected.experimental_bearer_token);
    credentials(selected.http_headers);
    credentials(selected.query_params);
    function forward(key: string, sensitive: boolean) {
      const alias = 'DESIGN_PROVIDER_' + Object.keys(env).length;
      env[alias] = process.env[key];
      if (sensitive) secret(env[alias]);
      return alias;
    }
    if (typeof provider.env_key === 'string')
      selected.env_key = forward(provider.env_key, true);
    if (table(provider.env_http_headers)) {
      selected.env_http_headers = Object.fromEntries(
        Object.entries(provider.env_http_headers).map(([key, value]) => [
          key,
          forward(
            String(value),
            credentialField(key) || credentialField(String(value)),
          ),
        ]),
      );
    }
    config.model_providers = { [name]: selected as TomlTable };
  }

  let endpoint = table(provider) ? provider.base_url : source.openai_base_url;
  if (
    !name ||
    name === 'openai' ||
    (table(provider) && provider.requires_openai_auth)
  ) {
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY']) {
      env[key] = process.env[key];
      secret(env[key]);
    }
    endpoint ??= 'https://api.openai.com/v1';
    const auth = await optionalFile(path.join(userHome, 'auth.json'));
    if (auth) {
      const data: unknown = JSON.parse(auth);
      if (!table(data)) throw new Error('无效的模型认证配置');
      secret(data.OPENAI_API_KEY);
      credentials(data.tokens);
      if (
        data.tokens &&
        !env.CODEX_API_KEY &&
        !source.openai_base_url &&
        !provider
      )
        endpoint = 'https://chatgpt.com/backend-api/codex';
      await writeFile(path.join(home, 'auth.json'), auth, { mode: 0o600 });
    }
  }
  await configureProxy(env, endpoint, signal, resolveProxy);
  signal.throwIfAborted();
  await writeFile(path.join(home, 'config.toml'), stringify(config), {
    mode: 0o600,
  });
  const longestFirst = [...secrets].sort((a, b) => b.length - a.length);
  return {
    env,
    cwd,
    skills,
    output: path.join(directory, 'reply.txt'),
    redact(text: string) {
      for (const value of longestFirst)
        text = text.replaceAll(value, '[已隐藏]');
      return text;
    },
  };
}
