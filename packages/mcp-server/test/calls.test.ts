import { expect, it } from 'vitest';
import { McpAccess, startMcpServer } from '../src';
import { connectClient } from './client-fixture';
import { batchFixture, card } from './batch-fixture';

async function connect(name = '校对工具') {
  const access = new McpAccess();
  access.setEnabled(true);
  const { token } = access.createClient(name);
  const service = await startMcpServer({ preferredPort: 0, access });
  const client = await connectClient(service.address, token, 'untrusted');
  return {
    client,
    service,
    token,
    async close() {
      await client.close();
      await service.close();
    },
  };
}

it('只记录已认证客户端的工具调用，省略无关设计稿和返回内容', async ({
  onTestFinished,
}) => {
  const { client, service, close } = await connect();
  onTestFinished(close);
  await client.listTools();
  const start = Date.now();
  await client.callTool({ name: 'list_directories', arguments: {} });
  const calls = service.recentCalls();
  expect(calls).toEqual([
    {
      client: '校对工具',
      tool: 'list_directories',
      result: 'success',
      timestamp: expect.any(Number),
      durationMs: expect.any(Number),
    },
  ]);
  expect(calls[0].timestamp).toBeGreaterThanOrEqual(start);
  expect(calls[0].durationMs).toBeGreaterThanOrEqual(0);
});

it('拒绝非法参数时只记录脱敏原因，排除请求、令牌和原始诊断', async ({
  onTestFinished,
}) => {
  const { client, service, token, close } = await connect();
  onTestFinished(close);
  const result = await client.callTool({
    name: 'list_directories',
    arguments: { [token]: '私密设计稿内容', screenshot: 'base64-private' },
  });
  expect(result.isError).toBe(true);
  const calls = service.recentCalls();
  expect(calls).toMatchObject([
    {
      client: '校对工具',
      tool: 'list_directories',
      result: 'failure',
      error: '工具参数不符合要求',
    },
  ]);
  expect(JSON.stringify(calls)).not.toContain(token);
  expect(JSON.stringify(calls)).not.toMatch(
    /私密设计稿内容|screenshot|base64-private/,
  );
});

it('目录和设计稿未授权时保留读写失败原因，不记录请求中的标识和名称', async ({
  onTestFinished,
}) => {
  const { client, service, token, close } = await connect();
  onTestFinished(close);
  for (const [name, args] of Object.entries({
    create_document: { directoryId: token, name: '私密名称' },
    get_editor_state: { documentId: token },
    rename_document: { documentId: token, newName: '私密名称' },
    begin_task: { documentId: token, scope: 'document' },
  })) {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError, name).toBe(true);
  }
  const calls = service.recentCalls();
  expect(calls).toMatchObject([
    { tool: 'begin_task', error: '设计稿不存在或无权写入' },
    { tool: 'rename_document', error: '设计稿不存在或无权写入' },
    { tool: 'get_editor_state', error: '设计稿不存在或无权读取' },
    { tool: 'create_document', error: '目录未授权写入' },
  ]);
  expect(JSON.stringify(calls)).not.toContain(token);
  expect(JSON.stringify(calls)).not.toContain('私密名称');
});

it('读取工具和局部写入任务均将纯空白元素 ID 视为参数错误', async ({
  onTestFinished,
}) => {
  const { client, service, close } = await connect();
  onTestFinished(close);
  const elementId = ' \t ';
  for (const [name, args] of Object.entries({
    batch_get: { elementIds: [elementId] },
    get_variables: { elementIds: [elementId] },
    search_elements: { parentId: elementId },
    snapshot_layout: { elementId },
    get_screenshot: { elementId },
    begin_task: { scope: ['card', elementId] },
  })) {
    const result = await client.callTool({
      name,
      arguments: { documentId: 'document', ...args },
    });
    expect(result.isError, name).toBe(true);
    expect.soft(service.recentCalls()[0]).toMatchObject({
      tool: name,
      error: '工具参数不符合要求',
    });
  }
});

it('续期、批次和结束任务均将纯空白任务 ID 视为参数错误', async ({
  onTestFinished,
}) => {
  const { client, service, close } = await connect();
  onTestFinished(close);
  for (const [name, args] of Object.entries({
    heartbeat_task: {},
    batch_design: { batchId: 'first', operations: [card] },
    end_task: {},
  })) {
    const result = await client.callTool({
      name,
      arguments: { taskId: ' \t ', ...args },
    });
    expect(result.isError, name).toBe(true);
    expect(service.recentCalls()[0]).toMatchObject({
      tool: name,
      error: '工具参数不符合要求',
    });
  }
});

it('调用记录用稳定错误码区分批次和任务失败，省略包含令牌的诊断', async () => {
  const { batch, call, service, token } = await batchFixture();
  const rejected = await batch('private', [
    { ...card, [token]: '私密设计稿内容' },
  ]);
  expect(JSON.stringify(rejected.error)).toContain(token);
  await batch('private');
  await call('heartbeat_task', { taskId: token });

  const failures = service
    .recentCalls()
    .filter((call) => call.result === 'failure');
  expect(failures).toMatchObject([
    { tool: 'heartbeat_task', error: 'TASK_INACTIVE' },
    { tool: 'batch_design', error: 'BATCH_ID_CONFLICT' },
    { tool: 'batch_design', error: 'INVALID_OPERATION' },
  ]);
  expect(JSON.stringify(failures)).not.toContain(token);
  expect(JSON.stringify(failures)).not.toMatch(
    /私密设计稿内容|不支持的字段|private/,
  );
});

it('未知工具的协议错误不会把任意工具名称写入记录', async ({
  onTestFinished,
}) => {
  const { client, service, token, close } = await connect();
  onTestFinished(close);
  await expect(
    client.callTool({ name: token, arguments: {} }),
  ).rejects.toThrow();
  const calls = service.recentCalls();
  expect(calls).toMatchObject([
    {
      tool: '未知工具',
      result: 'failure',
      error: '工具不存在或不可用',
    },
  ]);
  expect(JSON.stringify(calls)).not.toContain(token);
});

it('显示名称中误粘贴的凭据也不能进入调用记录', async ({ onTestFinished }) => {
  const { token } = new McpAccess().createClient('其他客户端');
  const { client, service, close } = await connect('校对工具 Bearer ' + token);
  onTestFinished(close);
  await client.callTool({ name: 'list_directories', arguments: {} });
  expect(service.recentCalls()[0].client).toBe('校对工具 [已隐藏]');
});
