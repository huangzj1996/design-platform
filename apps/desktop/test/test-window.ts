import { EventEmitter } from 'node:events';
import { vi } from 'vitest';

export function createTestWindow() {
  return {
    on: vi.fn(),
    once: vi.fn(),
    show: vi.fn(),
    isDestroyed: () => false,
    loadURL: vi.fn(),
    webContents: Object.assign(new EventEmitter(), {
      openDevTools: vi.fn(),
      ipc: Object.assign(new EventEmitter(), { handle: vi.fn() }),
    }),
  };
}
