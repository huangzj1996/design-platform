// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { McpSettings } from '../src/electron-render/mcp/McpSettings';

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
    }),
  });
  render(<McpSettings />);
  expect(await screen.findByRole('alert')).toHaveTextContent(address);
  await user.click(screen.getByRole('button', { name: 'MCP 设置' }));
  await user.click(screen.getByRole('button', { name: '复制地址' }));
  expect(await navigator.clipboard.readText()).toBe(address);
});
