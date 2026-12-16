import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { ask, expandSubtasks, stop } from './agent-ui';
import { readPublicTools } from './agent-live-evidence';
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
  tools?: { name: string; description?: string }[];
}

interface ModelRequest {
  input: {
    type?: string;
    call_id?: string;
    output?: string | { type: string; image_url?: string; text?: string }[];
    role?: string;
    content?: { text?: string }[];
    tools?: Tool[];
  }[];
  tools?: Tool[];
}

function guideBody(name: string) {
  const file = path.resolve(
    __dirname,
    '../../src/electron-main',
    name,
    'SKILL.md',
  );
  return readFileSync(file, 'utf8')
    .replaceAll('\r\n', '\n')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .trim();
}

const guides = {
  design: guideBody('design'),
  'design-review': guideBody('design-review'),
};

const region = { x: -8, y: 10, width: 64, height: 32 };
const probe = '为新增的页面安排导航绘制';
const workerTask = '核对导航设计要求并公开汇报';
const screenshot = {
  type: 'function_call',
  id: 'fc_screenshot',
  call_id: 'call_screenshot',
  namespace: 'mcp__design',
  name: 'get_screenshot',
  arguments: JSON.stringify({ region, background: '#123456' }),
};

function inspect({ input, tools = [] }: ModelRequest, prompt: string) {
  const texts = (role: string) =>
    input
      .filter((item) => item.role === role)
      .flatMap((item) => (item.content ?? []).map((part) => part.text ?? ''));
  const available = [...tools, ...input.flatMap((item) => item.tools ?? [])];
  const wait = available
    .flatMap((tool) => tool.tools ?? [])
    .find((tool) => tool.name === 'receive_results');
  const names = available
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
  const references = request?.split(/\s+/);
  function receipt(name: keyof typeof guides) {
    const marker = guides[name].split('\n', 1)[0];
    return {
      explicit: references?.includes('$' + name) ?? false,
      listed: texts('developer').some((text) =>
        text.replaceAll('\\', '/').includes('/' + name + '/SKILL.md'),
      ),
      marker: user.some((text) => text.includes(marker)),
      body: user.some(
        (text) =>
          text.includes('<name>' + name + '</name>') &&
          text.replaceAll('\r\n', '\n').includes(guides[name]),
      ),
    };
  }
  return {
    worker: !!request?.includes(workerTask),
    promptReceived: !!request,
    design: receipt('design'),
    review: receipt('design-review'),
    tools: names,
    waitLimit:
      wait?.description?.includes('waitMs') &&
      wait.description.includes('20000'),
  };
}

const builtins = [
  'list_mcp_resource_templates',
  'list_mcp_resources',
  'read_mcp_resource',
  'request_user_input',
];
const designTools = [
  'batch_get',
  'create_page_frame',
  'delegate_task',
  'forward_message',
  'get_editor_state',
  'get_schema',
  'get_screenshot',
  'get_variables',
  'inspect_layout',
  'pause_task',
  'receive_messages',
  'receive_results',
  'resume_task',
  'retry_task',
  'review_checkpoint',
  'search_elements',
  'snapshot_layout',
].map((name) => 'mcp__design__' + name);
const workerTools = [
  'batch_design',
  'batch_get',
  'get_editor_state',
  'get_schema',
  'get_screenshot',
  'get_variables',
  'inspect_layout',
  'receive_messages',
  'report_progress',
  'search_elements',
  'snapshot_layout',
].map((name) => 'mcp__design__' + name);

function probeCall({ input }: ModelRequest, worker: boolean) {
  const output = (id: string) =>
    input.find(
      (item) =>
        item.type === 'function_call_output' && item.call_id === 'call_' + id,
    )?.output;
  const call = (name: string, args: object) => ({
    type: 'function_call',
    id: 'fc_' + name,
    call_id: 'call_' + name,
    namespace: 'mcp__design',
    name,
    arguments: JSON.stringify(args),
  });
  if (worker) {
    if (!output('report_progress'))
      return call('report_progress', { kind: 'note', text: '已核对导航要求' });
    return;
  }
  const ticket = output('delegate_task');
  if (!ticket)
    return call('delegate_task', {
      task: workerTask,
      brief: '统一配色',
      context: '新页面',
      scope: { insertAtRoot: true },
    });
  if (!output('receive_results')) {
    const value = typeof ticket === 'string' ? ticket : ticket[0]?.text;
    const subtaskId = value?.match(/"subtaskId"\s*:\s*"([^"]+)"/)?.[1];
    if (subtaskId) return call('receive_results', { subtaskId });
  }
}

test('真实 Codex 在创建、查询和局部修改时向模型提供设计与检查指南、限定工具和截图像素', async ({
  desktop,
  codexBin,
}, info) => {
  test.setTimeout(90_000);
  let prompt = '';
  let otherCalls = 0;
  let imageUrl: string | undefined;
  let hasBounds = false;
  const receipts: ReturnType<typeof inspect>[] = [];
  const server = createServer(async (req, res) => {
    if (req.url !== '/v1/responses') {
      otherCalls++;
      res.writeHead(404).end();
      return;
    }
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const body: ModelRequest = JSON.parse(Buffer.concat(parts).toString());
    const receipt = inspect(body, prompt);
    receipts.push(receipt);
    if (receipts.length === 2) {
      const output = body.input.find(
        (item) =>
          item.type === 'function_call_output' &&
          item.call_id === screenshot.call_id,
      )?.output;
      if (Array.isArray(output)) {
        imageUrl = output.find(
          (part) => part.type === 'input_image',
        )?.image_url;
        hasBounds = output.some((part) =>
          part.text?.includes(JSON.stringify(region)),
        );
      }
    }
    const item =
      receipts.length === 1
        ? screenshot
        : (prompt === probe && probeCall(body, receipt.worker)) || {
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
      probe,
    ]) {
      const start = receipts.length;
      await ask(page, prompt);
      await expect(stop(page)).toBeHidden({ timeout: 25_000 });
      const round = receipts.slice(start);
      const build = executable ? 'Forge' : 'Playwright';
      const capture =
        start === 0
          ? {
              inputImage:
                imageUrl?.startsWith('data:image/png;base64,iVBORw0KGgo') ??
                false,
              hasBounds,
            }
          : undefined;
      const log = JSON.stringify({
        build,
        mode,
        prompt,
        round,
        otherCalls,
        capture,
      });
      console.log(log);
      await info.attach('model-request', {
        body: log,
        contentType: 'application/json',
      });
      expect(otherCalls).toBe(0);
      expect(round.length).toBeGreaterThan(0);
      if (prompt === probe) {
        expect(round.filter(({ worker }) => worker)).toHaveLength(2);
        await expect(page.getByTestId('agent-subtasks')).toContainText(
          '已完成 1/1',
        );
        const turn = page.getByTestId('agent-turn').last();
        await expandSubtasks(turn);
        const records = await readPublicTools(turn);
        expect(records).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              actor: '主智能体',
              name: 'delegate_task\n成功',
            }),
            expect.objectContaining({
              attempt: 1,
              name: 'report_progress\n成功',
            }),
          ]),
        );
      }
      if (capture) {
        expect(capture).toEqual({ inputImage: true, hasBounds: true });
        await page
          .getByTestId('agent-tool')
          .filter({ hasText: 'get_screenshot' })
          .click();
        const detail = page.getByTestId('agent-tool-detail');
        await expect(detail).toContainText('64 × 32');
        await expect(
          detail.getByRole('img', { name: '工具截图', exact: true }),
        ).toHaveAttribute('src', imageUrl!);
      }
      for (const receipt of round) {
        if (!receipt.worker) expect(receipt.waitLimit).toBe(true);
        const guide = {
          explicit: mode === '1',
          listed: mode === '1',
          marker: mode === '1',
          body: mode === '1',
        };
        expect(receipt).toMatchObject({
          promptReceived: true,
          design: guide,
          review: guide,
        });
        expect(
          receipt.tools.filter((name) => !builtins.includes(name)),
        ).toEqual(receipt.worker ? workerTools : designTools);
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
