import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { app, ipcMain } from 'electron';
import { startMcpServer } from '@design-ai/mcp-server';
import {
  GET_MCP_STATUS_CHANNEL,
  type McpStatus,
} from '../../electron-preload/contract';

let service: Promise<Awaited<ReturnType<typeof startMcpServer>> | null>;

async function readPreferredPort(): Promise<number | undefined> {
  try {
    const file = path.join(app.getPath('userData'), 'mcp-settings.json');
    const { preferredPort } = JSON.parse(await readFile(file, 'utf8'));
    if (
      Number.isInteger(preferredPort) &&
      preferredPort > 0 &&
      preferredPort <= 65535
    ) {
      return preferredPort;
    }
  } catch {
    // First launch or unreadable preferences. Keep the default port.
  }
  return undefined;
}

export function startDesktopMcp() {
  service = readPreferredPort()
    .then((preferredPort) => startMcpServer({ preferredPort }))
    .catch(() => null);
  ipcMain.handle(GET_MCP_STATUS_CHANNEL, async (): Promise<McpStatus> => {
    const running = await service;
    if (!running) return { status: 'failed' };
    const { address, preferredPort } = running;
    return { status: 'running', address, preferredPort };
  });
  app.on('will-quit', () => {
    void service.then((running) => running?.close());
  });
}

/** Only main-process consumers may authenticate as the internal client. */
export async function internalMcpToken() {
  const running = await service;
  if (!running) throw new Error('本机 MCP 服务未启动');
  return running.internalToken;
}
