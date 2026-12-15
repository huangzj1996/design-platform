import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { parse } from 'smol-toml';
import { runDesignCodex } from '../src/electron-main/codex-provider';
import { verifyCodexCancellation } from './verify-codex-cancellation';

// cspell:ignore smol

if (process.argv.includes('--cancel-only')) {
  await verifyCodexCancellation();
  console.log('PASS 取消后进程树已结束，临时目录已清理。');
} else {
  await verifyLocalCodex();
}

async function verifyLocalCodex() {
  const token = randomBytes(32).toString('base64url');
  const marker = randomBytes(4).toString('hex');
  const tools: string[] = [];
  let otherCalls = 0;
  let queries = 0;
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/responses') {
      const parts: Buffer[] = [];
      for await (const chunk of req) parts.push(chunk);
      const body = JSON.parse(Buffer.concat(parts).toString());
      for (const tool of body.tools ??
        body.input.find(
          (item: { type: string }) => item.type === 'additional_tools',
        )?.tools ??
        []) {
        if (tool.type === 'namespace') {
          for (const member of tool.tools)
            tools.push(
              tool.name === 'functions'
                ? member.name
                : tool.name + '__' + member.name,
            );
        } else tools.push(tool.name ?? tool.type);
      }
      res
        .writeHead(400, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message: 'inventory recorded' } }));
      return;
    }
    if (req.url === '/other') otherCalls++;
    if (req.url !== '/mcp' || req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401).end();
      return;
    }
    const mcp = new McpServer({ name: 'schema-test', version: '1.0.0' });
    mcp.registerTool(
      'get_schema',
      { description: '返回画框元素的布局规范和本次规范编号。' },
      () => {
        queries++;
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                frame: { defaultLayout: 'horizontal' },
                schemaCode: marker,
              }),
            },
          ],
        };
      },
    );
    res.once('close', () => void mcp.close());
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  assert(bound && typeof bound !== 'string');
  const base = 'http://127.0.0.1:' + bound.port;
  const progress: string[] = [];
  const request = {
    prompt:
      '请调用 design MCP 服务的 get_schema 工具，使用空参数 {}，查询画框默认布局。只回答该工具返回的英文布局值和本次规范编号。',
    token,
    address: base + '/mcp',
    onActivity() {},
    onProgress(event: { type: string; text: string }) {
      if (event.type === 'tool') progress.push(event.text);
    },
  };

  const originalHome = process.env.CODEX_HOME;
  const directory = await mkdtemp(
    path.join(tmpdir(), 'design-ai-codex-inventory-'),
  );
  try {
    try {
      const userHome = originalHome || path.join(homedir(), '.codex');
      const profile = await readFile(
        path.join(userHome, 'config.toml'),
        'utf8',
      ).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      const model = parse(profile).model;
      await copyFile(
        path.join(userHome, 'models_cache.json'),
        path.join(directory, 'models_cache.json'),
      ).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err;
      });
      process.env.CODEX_HOME = directory;
      const config = [
        typeof model === 'string' ? 'model = ' + JSON.stringify(model) : '',
        'model_provider = "inventory"',
        '[model_providers.inventory]',
        'name = "inventory"',
        'base_url = "' + base + '/v1"',
        'wire_api = "responses"',
        'request_max_retries = 0',
        'stream_max_retries = 0',
        '[mcp_servers.other]',
        'url = "' + base + '/other"',
      ].join('\n');
      await writeFile(path.join(directory, 'config.toml'), config);
      await assert.rejects(
        runDesignCodex({ ...request, signal: AbortSignal.timeout(30_000) }),
        { stage: 'execution' },
      );
      assert.equal(otherCalls, 0);
      assert(tools.includes('mcp__design__get_schema'), JSON.stringify(tools));
      assert.deepEqual(
        tools.filter(
          (name) =>
            ![
              'list_mcp_resources',
              'list_mcp_resource_templates',
              'read_mcp_resource',
              'request_user_input',
              'mcp__design__get_schema',
            ].includes(name),
        ),
        [],
      );
      console.log('PASS 本地 Codex 发给测试模型的工具清单', tools.join('、'));
      console.log(
        'PASS 无 Shell、文件、图片读取、网页搜索和其他 MCP 工具。其他服务收到 0 次请求。',
      );
    } finally {
      if (originalHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = originalHome;
    }
    if (process.argv.includes('--inventory-only')) return;
    const answer = await runDesignCodex({
      ...request,
      signal: AbortSignal.timeout(180_000),
    });
    assert(queries > 0, '设计服务未收到 get_schema 请求');
    assert(progress.includes('get_schema'), '未收到 get_schema 进度');
    assert(
      answer.includes('horizontal') && answer.includes(marker),
      '公开回复应包含工具返回的布局和随机编号',
    );
    assert(!answer.includes(token));
    console.log(
      'PASS 真实模型已调用指定本机 MCP 的 get_schema，工具进度可见。',
    );
    console.log(
      'PASS 公开回复包含画框默认布局 horizontal 和本次随机规范编号。',
    );
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(directory, { recursive: true, force: true });
  }
}
