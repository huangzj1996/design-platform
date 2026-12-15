import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { ask, stop } from './agent-ui';
import { expect, test } from './desktop';

const mode = process.env.DESIGN_AI_VERIFY_SKILL;
const executable = process.env.DESIGN_AI_FORGE_EXECUTABLE;
test.skip(mode !== '1' && mode !== 'control', '需要本地 Codex CLI');
test.use({
  // eslint-disable-next-line no-empty-pattern
  codexBin: async ({}, use, info) => {
    const home = info.outputPath('model');
    await mkdir(home, { recursive: true });
    await use(home);
  },
});

interface Tool {
  type: string;
  name?: string;
  tools?: { name: string }[];
}

interface ModelRequest {
  input: {
    role?: string;
    content?: { text?: string }[];
    tools?: Tool[];
  }[];
  tools?: Tool[];
}

function inspect({ input, tools = [] }: ModelRequest, prompt: string) {
  const texts = (role: string) =>
    input
      .filter((item) => item.role === role)
      .flatMap((item) => (item.content ?? []).map((part) => part.text ?? ''));
  const names = [...tools, ...input.flatMap((item) => item.tools ?? [])]
    .flatMap((tool) => {
      if (tool.type !== 'namespace') return tool.name ?? tool.type;
      return tool.tools!.map((member) =>
        tool.name === 'functions'
          ? member.name
          : tool.name + '__' + member.name,
      );
    })
    .sort();
  const user = texts('user');
  const request = user.find((text) => text.includes(prompt));
  const marker = 'Design for the next edit';
  return {
    promptReceived: !!request,
    explicit: request?.includes('$design') ?? false,
    listed: texts('developer').some((text) =>
      /[/\\]design[/\\]SKILL\.md/.test(text),
    ),
    marker: user.some((text) => text.includes(marker)),
    body: user.some(
      (text) =>
        text.includes('<name>design</name>') &&
        text.includes(marker) &&
        text.includes('Preserve the original records and IDs'),
    ),
    tools: names,
  };
}

const builtins = [
  'list_mcp_resource_templates',
  'list_mcp_resources',
  'read_mcp_resource',
  'request_user_input',
];
const designTools = [
  'batch_design',
  'batch_get',
  'get_editor_state',
  'get_schema',
  'get_screenshot',
  'get_variables',
  'search_elements',
  'snapshot_layout',
].map((name) => 'mcp__design__' + name);

test('真实 Codex 在创建、查询和局部修改时向模型提供设计指南和限定工具', async ({
  desktop,
  codexBin,
}, info) => {
  test.setTimeout(90_000);
  let prompt = '';
  let otherCalls = 0;
  const receipts: ReturnType<typeof inspect>[] = [];
  const server = createServer(async (req, res) => {
    if (req.url !== '/v1/responses') {
      otherCalls++;
      res.writeHead(404).end();
      return;
    }
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    receipts.push(inspect(JSON.parse(Buffer.concat(parts).toString()), prompt));
    const item = {
      type: 'message',
      id: 'msg_test',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'OK' }],
    };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of [
      { type: 'response.output_item.done', item },
      { type: 'response.completed', response: { id: 'resp_test' } },
    ])
      res.write('data: ' + JSON.stringify(event) + '\n\n');
    res.end();
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('模型端点未启动');
    const base = 'http://127.0.0.1:' + address.port;
    await writeFile(
      path.join(codexBin!, 'config.toml'),
      [
        'model = "design-test"',
        'model_provider = "inventory"',
        '[model_providers.inventory]',
        'name = "inventory"',
        'base_url = "' + base + '/v1"',
        'wire_api = "responses"',
        'request_max_retries = 0',
        'stream_max_retries = 0',
        '[mcp_servers.other]',
        'url = "' + base + '/other"',
      ].join('\n'),
    );
    const page = executable
      ? await desktop.restart({ executable })
      : desktop.page;
    await page.getByTestId('home-create').click();
    for (prompt of [
      '用中文设计一个客户管理页面。',
      '页面标题的字号是多少？',
      '只把新增客户按钮的圆角改成 8。',
    ]) {
      const start = receipts.length;
      await ask(page, prompt);
      await expect(stop(page)).toBeHidden({ timeout: 25_000 });
      const round = receipts.slice(start);
      const build = executable ? 'Forge' : 'Playwright';
      const log = JSON.stringify({ build, mode, prompt, round, otherCalls });
      console.log(log);
      await info.attach('model-request', {
        body: log,
        contentType: 'application/json',
      });
      expect(otherCalls).toBe(0);
      expect(round.length).toBeGreaterThan(0);
      for (const receipt of round) {
        expect(receipt).toMatchObject({
          promptReceived: true,
          explicit: mode === '1',
          listed: mode === '1',
          marker: mode === '1',
          body: mode === '1',
        });
        expect(
          receipt.tools.filter((name) => !builtins.includes(name)),
        ).toEqual(designTools);
      }
      await expect(page.getByTestId('agent-turn').last()).toContainText(
        '设计稿无变化',
      );
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
