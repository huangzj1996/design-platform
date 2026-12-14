// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { McpAccess, startMcpServer } from '@design-ai/mcp-server';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { McpSettings } from '../src/electron-render/mcp/McpSettings';

afterEach(() => {
  cleanup();
  // cspell:ignore unstub
  vi.unstubAllGlobals();
});

async function launch() {
  const access = new McpAccess();
  access.setEnabled(true);
  const { token } = access.createClient('设计工具');
  const service = await startMcpServer({ preferredPort: 0, access });
  const client = new Client({ name: 'sdk', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(service.address), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  );
  vi.stubGlobal('designAi', {
    getMcpStatus: async () => ({
      status: 'running',
      address: service.address,
      preferredPort: Number(new URL(service.address).port),
      settings: access.settings(),
    }),
    getMcpCalls: async () => service.recentCalls(),
  });
  const user = userEvent.setup();
  const view = render(<McpSettings />);
  return {
    user,
    client,
    token,
    async open() {
      await user.click(screen.getByRole('button', { name: 'MCP 设置' }));
      return within(await screen.findByRole('region', { name: '调用记录' }));
    },
    async close() {
      view.unmount();
      await client.close();
      await service.close();
    },
  };
}

it('查看真实工具调用并展开脱敏错误，可在设置页刷新记录', async ({
  onTestFinished,
}) => {
  const { user, open, client, token, close } = await launch();
  onTestFinished(close);
  await client.callTool({ name: 'list_directories', arguments: {} });
  const history = await open();
  expect(await history.findByText('list_directories')).toBeVisible();
  expect(history.getByText('设计工具')).toBeVisible();
  expect(history.getByText('成功')).toBeVisible();
  expect(history.getByText(/\d+ ms/)).toBeVisible();
  expect(history.getByText(/\d\d:\d\d:\d\d/)).toBeVisible();
  await client.callTool({
    name: 'get_schema',
    arguments: { [token]: '私密参数' },
  });
  await user.click(history.getByRole('button', { name: '刷新调用记录' }));
  expect(await history.findByText('get_schema')).toBeVisible();
  await user.click(history.getByText('失败'));
  expect(history.getByText('工具参数不符合要求')).toBeVisible();
  expect(document.body).not.toHaveTextContent(token);
  expect(document.body).not.toHaveTextContent('私密参数');
});

it('只保留最近 200 次调用，重启服务后清空', async ({ onTestFinished }) => {
  const app = await launch();
  try {
    await app.client.callTool({ name: 'get_schema', arguments: {} });
    for (let i = 0; i < 200; i++) {
      await app.client.callTool({ name: 'list_directories', arguments: {} });
    }
    const history = await app.open();
    expect(await history.findAllByText('list_directories')).toHaveLength(200);
    expect(history.queryByText('get_schema')).toBeNull();
  } finally {
    await app.close();
  }
  const restarted = await launch();
  onTestFinished(restarted.close);
  const history = await restarted.open();
  expect(await history.findByText('暂无调用记录')).toBeVisible();
}, 20_000);

it('有目标设计稿时一并显示稿名', async () => {
  const user = userEvent.setup();
  vi.stubGlobal('designAi', {
    getMcpStatus: async () => ({
      status: 'running',
      address: 'http://127.0.0.1:17890/mcp',
      preferredPort: 17890,
      settings: { enabled: false, preferredPort: 17890, clients: [] },
    }),
    getMcpCalls: async () => [
      {
        client: '内置 Agent',
        tool: 'get_editor_state',
        documentName: '商城首页',
        timestamp: Date.now(),
        durationMs: 7,
        result: 'success',
      },
    ],
  });
  render(<McpSettings />);
  await user.click(screen.getByRole('button', { name: 'MCP 设置' }));
  expect(await screen.findByText('商城首页')).toBeVisible();
});
