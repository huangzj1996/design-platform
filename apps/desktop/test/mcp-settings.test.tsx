// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { McpSettings } from '../src/electron-render/mcp/McpSettings';
import type { McpAccessAction } from '../src/electron-preload/contract';

afterEach(() => {
  cleanup();
  // cspell:ignore unstub
  vi.unstubAllGlobals();
});

it('端口被占用时提示更新客户端并复制实际监听地址', async () => {
  const user = userEvent.setup();
  const address = 'http://127.0.0.1:43210/mcp';
  vi.stubGlobal('designAi', {
    getMcpStatus: async () => ({
      status: 'running',
      address,
      preferredPort: 17890,
      settings: { clients: [], enabled: false, preferredPort: 17890 },
    }),
  });
  render(<McpSettings />);
  expect(await screen.findByRole('alert')).toHaveTextContent(address);
  await user.click(screen.getByRole('button', { name: 'MCP 设置' }));
  await user.click(screen.getByRole('button', { name: '复制地址' }));
  expect(await navigator.clipboard.readText()).toBe(address);
});

it('仅创建或轮换时显示令牌，关闭后复制的配置使用占位符和当前地址', async () => {
  const user = userEvent.setup();
  const address = 'http://127.0.0.1:43210/mcp';
  const clients: { id: string; name: string; directories: never[] }[] = [];
  const settings = { clients, enabled: false };
  vi.stubGlobal('designAi', {
    getMcpStatus: async () => ({
      status: 'running',
      address,
      preferredPort: 17890,
      settings,
    }),
    updateMcpAccess: async (action: McpAccessAction) => {
      if (action.type === 'enable') settings.enabled = action.enabled;
      if (action.type === 'create') {
        clients.push({ id: 'a', name: action.name, directories: [] });
        return { settings, issued: { id: 'a', token: 'initial-secret' } };
      }
      if (action.type === 'rotate')
        return { settings, issued: { id: action.id, token: 'new-secret' } };
      if (action.type === 'revoke') clients.splice(0);
      return { settings: { ...settings } };
    },
  });
  render(<McpSettings />);
  const click = (name: string) =>
    user.click(screen.getByRole('button', { name }));
  await click('MCP 设置');
  await user.click(await screen.findByRole('switch'));
  expect(await screen.findByText('外部访问已开启')).toBeVisible();
  await user.type(
    screen.getByRole('textbox', { name: '客户端名称' }),
    '设计助手',
  );
  await click('添加客户端');
  expect(await screen.findByText('initial-secret')).toBeVisible();
  await click('复制连接配置');
  expect(await navigator.clipboard.readText()).toContain(
    'Bearer initial-secret',
  );
  await click('关闭设置');
  await click('MCP 设置');
  expect(screen.queryByText('initial-secret')).toBeNull();
  await click('复制连接配置');
  const config = JSON.parse(await navigator.clipboard.readText());
  expect(config).toMatchObject({
    url: address,
    headers: { Authorization: 'Bearer <TOKEN>' },
  });
  await click('重新生成令牌');
  expect(await screen.findByText('new-secret')).toBeVisible();
  await click('我已保存');
  expect(screen.queryByText('new-secret')).toBeNull();
  await click('撤销授权');
  expect(screen.queryByText('设计助手')).toBeNull();
});

it('给特定客户端添加目录，修改读写权限并移除', async () => {
  const user = userEvent.setup();
  const settings = {
    enabled: true,
    preferredPort: 17890,
    clients: [
      {
        name: '本机工具',
        id: 'a',
        directories: [] as { id: string; path: string; permission: string }[],
      },
    ],
  };
  vi.stubGlobal('designAi', {
    getMcpStatus: async () => ({
      status: 'running',
      address: 'http://127.0.0.1:17890/mcp',
      preferredPort: 17890,
      settings,
    }),
    updateMcpAccess: async (action: McpAccessAction) => {
      const { directories } = settings.clients.find(
        (client) => 'id' in action && client.id === action.id,
      )!;
      if (action.type === 'grant')
        directories.push({ id: 'd', path: 'D:/design', permission: 'read' });
      if (action.type === 'permission' && action.directoryId === 'd')
        directories[0].permission = action.permission;
      if (action.type === 'remove' && action.directoryId === 'd')
        directories.splice(0);
      return { settings: { ...settings } };
    },
  });
  render(<McpSettings />);
  await user.click(screen.getByRole('button', { name: 'MCP 设置' }));
  await user.click(await screen.findByRole('button', { name: '添加目录' }));
  const select = await screen.findByRole('combobox', {
    name: 'D:/design 权限',
  });
  expect(select).toHaveValue('read');
  await user.selectOptions(select, 'read-write');
  expect(select).toHaveValue('read-write');
  await user.click(screen.getByRole('button', { name: '移除 D:/design' }));
  expect(screen.queryByText('D:/design')).toBeNull();
});
