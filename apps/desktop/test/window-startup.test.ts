import { afterEach, expect, it, vi } from 'vitest';

const window = vi.hoisted(() => ({
  on: vi.fn(),
  loadURL: vi.fn(),
  webContents: { openDevTools: vi.fn() },
}));

vi.mock('electron-squirrel-startup', () => ({ default: false }));
vi.mock('electron', () => ({
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => '.',
    on: vi.fn(),
    whenReady: async () => {},
  },
  BrowserWindow: function () {
    return window;
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));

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
