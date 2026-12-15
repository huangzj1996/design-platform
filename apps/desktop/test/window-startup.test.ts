import { afterEach, expect, it, vi } from 'vitest';
import { EDITOR_SYNC } from '../src/electron-preload/editor';
import { createTestWindow } from './test-window';

const window = createTestWindow();
const created = vi.fn();

vi.mock('../src/electron-main/mcp/service');
vi.mock('../src/electron-main/conversation-store');
vi.mock('electron-squirrel-startup', () => ({ default: false }));
vi.mock('electron', () => ({
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => '.',
    on: vi.fn(),
    once: vi.fn(),
    whenReady: async () => {},
  },
  BrowserWindow: function (options: unknown) {
    created(options);
    return window;
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

it.each(['paint', 'editor'])(
  '等待首帧和工作区都就绪才显示窗口，先到达 %s',
  async (first) => {
    vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://localhost');
    await import('../src/electron-main/main');
    expect(window.loadURL).toHaveBeenCalled();
    expect(created).toHaveBeenCalledWith(
      expect.objectContaining({ show: false }),
    );
    expect(window.show).not.toHaveBeenCalled();
    const ready = window.once.mock.calls.find(
      ([event]) => event === 'ready-to-show',
    );
    const paint = () => ready?.[1]();
    const sync = () => window.webContents.ipc.emit(EDITOR_SYNC);
    if (first === 'paint') paint();
    else sync();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(window.show).not.toHaveBeenCalled();
    if (first === 'paint') sync();
    else paint();
    await new Promise<void>((resolve) => setImmediate(resolve));
    sync();
    expect(window.show).toHaveBeenCalledTimes(1);
  },
);

afterEach(() => {
  // cspell:ignore unstub
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

it.each([
  [undefined, 0],
  ['0', 0],
  ['1', 1],
] as const)(
  '开发窗口按 DESIGN_AI_OPEN_DEVTOOLS=%s 启动',
  async (setting, calls) => {
    vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://localhost');
    vi.stubEnv('DESIGN_AI_OPEN_DEVTOOLS', setting);
    await import('../src/electron-main/main');
    expect(window.loadURL).toHaveBeenCalledWith('http://localhost');
    expect(window.webContents.openDevTools).toHaveBeenCalledTimes(calls);
  },
);
