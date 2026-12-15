import type { SaveDialogOptions, SaveDialogReturnValue } from 'electron';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesignAiApi } from '../src/electron-preload/contract';
import { createTestWindow } from './test-window';

const owner = createTestWindow();
const electron = {
  sender: {},
  owner,
  handlers: new Map<
    string,
    (event: { sender: object }, input: unknown) => unknown
  >(),
  expose: vi.fn<(name: string, api: DesignAiApi) => void>(),
  fromWebContents: vi.fn(() => owner),
  showSaveDialog:
    vi.fn<
      (
        owner: object,
        options: SaveDialogOptions,
      ) => Promise<SaveDialogReturnValue>
    >(),
};

vi.mock('electron', () => ({
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => directory,
    on: vi.fn(),
    once: (event: string, listener: () => void) => {
      if (event === 'will-quit') quit = listener;
    },
    whenReady: async () => {},
  },
  BrowserWindow: Object.assign(
    function () {
      return electron.owner;
    },
    {
      fromWebContents: electron.fromWebContents,
    },
  ),
  dialog: { showSaveDialog: electron.showSaveDialog },
  shell: {},
  contextBridge: { exposeInMainWorld: electron.expose },
  ipcMain: {
    handle: (
      channel: string,
      handler: (event: { sender: object }, input: unknown) => unknown,
    ) => electron.handlers.set(channel, handler),
    on: vi.fn(),
  },
  ipcRenderer: {
    invoke: async (channel: string, input: unknown) => {
      const handler = electron.handlers.get(channel);
      if (handler === undefined)
        throw new Error(`Missing IPC handler: ${channel}`);
      return handler({ sender: electron.sender }, input);
    },
  },
}));

vi.mock('../src/electron-main/mcp/service');
vi.mock('electron-squirrel-startup', () => ({ default: false }));

let directory: string;
let quit: (() => void) | undefined;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-layer-export-ipc-'));
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://localhost');
});

afterEach(async () => {
  // cspell:ignore unstub
  vi.unstubAllGlobals();
  quit?.();
  await rm(directory, { recursive: true, force: true });
});

it('saves the renderer export using the window that requested the dialog', async () => {
  await import('../src/electron-main/main');
  await import('../src/electron-preload/preload');
  const [, api] = electron.expose.mock.calls[0];
  const sourcePath = path.join(directory, 'design.json');
  const filePath = path.join(directory, 'export.webp');
  electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath });
  const bytes = Uint8Array.of(1, 2, 3);

  await expect(
    api.saveLayerExport({
      format: 'webp',
      scale: 3,
      elementName: '封面',
      filePath: sourcePath,
      bytes,
    }),
  ).resolves.toEqual({ status: 'exported', filePath });

  expect(electron.fromWebContents).toHaveBeenCalledWith(electron.sender);
  expect(electron.showSaveDialog).toHaveBeenCalledWith(
    electron.owner,
    expect.objectContaining({
      defaultPath: path.join(directory, '封面@3x.webp'),
      filters: [{ name: 'WebP', extensions: ['webp'] }],
    }),
  );
  expect(await readFile(filePath)).toEqual(Buffer.from(bytes));
});
