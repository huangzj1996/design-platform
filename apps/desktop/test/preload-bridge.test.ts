import { createBlankDocument } from '@design-ai/editor-core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CHOOSE_IMAGE_ASSET_CHANNEL,
  CLOSE_REQUEST_CHANNEL,
  CONFIRM_CLOSE_CHANNEL,
  REQUEST_ELEMENT_SUGGESTIONS_CHANNEL,
  CANCEL_ELEMENT_SUGGESTIONS_CHANNEL,
  ELEMENT_SUGGESTION_PROGRESS_CHANNEL,
  CREATE_DESIGN_FILE_CHANNEL,
  DELETE_DESIGN_FILE_CHANNEL,
  HOME_SESSION_TAB,
  LOAD_IMAGE_ASSETS_CHANNEL,
  LOAD_SESSION_CHANNEL,
  LOAD_SHADER_ASSETS_CHANNEL,
  OPEN_DESIGN_FILE_CHANNEL,
  OPEN_DESIGN_FILE_PATH_CHANNEL,
  RENAME_DESIGN_FILE_CHANNEL,
  SAVE_DESIGN_FILE_CHANNEL,
  SAVE_SESSION_CHANNEL,
  type AppSession,
  type DesignAiApi,
  type SaveDesignFileInput,
} from '../src/electron-preload/contract';

const electron = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn<(name: string, api: DesignAiApi) => void>(),
  invoke: vi.fn(),
  on: vi.fn(),
  send: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: electron.exposeInMainWorld },
  ipcRenderer: {
    invoke: electron.invoke,
    on: electron.on,
    send: electron.send,
    removeListener: electron.removeListener,
  },
}));

let exposedName: string;
let exposedApi: DesignAiApi;
let exposeCalls: number;

beforeAll(async () => {
  await import('../src/electron-preload/preload');
  exposeCalls = electron.exposeInMainWorld.mock.calls.length;
  [exposedName, exposedApi] = electron.exposeInMainWorld.mock.calls[0];
});

describe('preload bridge', () => {
  it('forwards cancellation with both project and execution identities through its dedicated channel', async () => {
    const input = { projectId: 'project-1', runId: 'run-1' };
    electron.invoke.mockResolvedValueOnce(undefined);
    await expect(
      exposedApi.cancelElementSuggestions(input),
    ).resolves.toBeUndefined();
    expect(electron.invoke).toHaveBeenCalledWith(
      CANCEL_ELEMENT_SUGGESTIONS_CHANNEL,
      input,
    );
  });

  it('forwards the suggestion snapshot and execution identity through the dedicated channel', async () => {
    const input = {
      projectId: 'project-1',
      runId: 'run-1',
      elementId: 'button',
      requirement: '修改宽度',
      document: createBlankDocument(),
    };
    const result = { status: 'failed', message: '本地 Codex 无法启动' };
    electron.invoke.mockResolvedValueOnce(result);
    await expect(exposedApi.requestElementSuggestions(input)).resolves.toEqual(
      result,
    );
    expect(electron.invoke).toHaveBeenCalledWith(
      REQUEST_ELEMENT_SUGGESTIONS_CHANNEL,
      input,
    );
  });

  it('passes progress payloads to the renderer without exposing the native event', () => {
    const listener = vi.fn();
    const unsubscribe = exposedApi.onElementSuggestionProgress(listener);
    const registration = electron.on.mock.calls.findLast(
      ([channel]) => channel === ELEMENT_SUGGESTION_PROGRESS_CHANNEL,
    );
    if (!registration) throw new Error('Missing progress listener');
    const progress = {
      projectId: 'project-1',
      runId: 'run-1',
      message: 'Codex 已启动',
    };
    registration[1]({ sender: 'native-event' }, progress);
    expect(listener).toHaveBeenCalledWith(progress);
    unsubscribe();
  });

  it('exposes the design API as window.designAi', () => {
    expect(exposeCalls).toBe(1);
    expect(exposedName).toBe('designAi');
    expect(exposedApi).toBeDefined();
  });

  it('opens design files through the open channel', async () => {
    await exposedApi.openDesignFile();

    expect(electron.invoke).toHaveBeenCalledWith(OPEN_DESIGN_FILE_CHANNEL);
  });

  it('opens a known design file through the path channel', async () => {
    const filePath = '/tmp/上次的设计稿.json';

    await exposedApi.openDesignFileAt(filePath);

    expect(electron.invoke).toHaveBeenCalledWith(
      OPEN_DESIGN_FILE_PATH_CHANNEL,
      filePath,
    );
  });

  it('creates design files through the create channel', async () => {
    await exposedApi.createDesignFile();

    expect(electron.invoke).toHaveBeenCalledWith(CREATE_DESIGN_FILE_CHANNEL);
  });

  it('saves design files through the save channel', async () => {
    const input: SaveDesignFileInput = {
      filePath: '/tmp/未命名.json',
      document: createBlankDocument(),
    };

    await exposedApi.saveDesignFile(input);

    expect(electron.invoke).toHaveBeenCalledWith(
      SAVE_DESIGN_FILE_CHANNEL,
      input,
    );
  });

  it('loads the session through the session channel', async () => {
    await exposedApi.loadSession();

    expect(electron.invoke).toHaveBeenCalledWith(LOAD_SESSION_CHANNEL);
  });

  it('renames a design through its dedicated channel', async () => {
    const input = { filePath: '/tmp/原稿.json', newName: '新版.json' };
    await exposedApi.renameDesignFile(input);
    expect(electron.invoke).toHaveBeenCalledWith(
      RENAME_DESIGN_FILE_CHANNEL,
      input,
    );
  });

  it('requests confirmed deletion through its dedicated channel', async () => {
    await exposedApi.deleteDesignFile('/tmp/原稿.json');
    expect(electron.invoke).toHaveBeenCalledWith(
      DELETE_DESIGN_FILE_CHANNEL,
      '/tmp/原稿.json',
    );
  });

  it('chooses and copies an image through its dedicated channel', async () => {
    const input = { filePath: '/tmp/设计稿.json' };
    await exposedApi.chooseImageAsset(input);
    expect(electron.invoke).toHaveBeenCalledWith(
      CHOOSE_IMAGE_ASSET_CHANNEL,
      input,
    );
  });

  it('resolves image assets through their dedicated channel', async () => {
    const input = { filePath: '/tmp/设计稿.json', urls: ['assets/a.png'] };
    await exposedApi.loadImageAssets(input);
    expect(electron.invoke).toHaveBeenCalledWith(
      LOAD_IMAGE_ASSETS_CHANNEL,
      input,
    );
  });

  it('resolves shader assets through their dedicated channel', async () => {
    const input = { filePath: '/tmp/设计稿.json', urls: ['shaders/glow.frag'] };
    await exposedApi.loadShaderAssets(input);
    expect(electron.invoke).toHaveBeenCalledWith(
      LOAD_SHADER_ASSETS_CHANNEL,
      input,
    );
  });

  it('saves the session through the session channel', async () => {
    const session: AppSession = {
      activeTab: HOME_SESSION_TAB,
      projects: [
        { filePath: '/tmp/设计稿.json', openedAt: '2026-11-22T10:30:00.000Z' },
      ],
      recent: [],
    };

    await exposedApi.saveSession(session);

    expect(electron.invoke).toHaveBeenCalledWith(SAVE_SESSION_CHANNEL, session);
  });

  it('subscribes to and unsubscribes from close requests', () => {
    const listener = vi.fn();

    const unsubscribe = exposedApi.onCloseRequest(listener);

    expect(electron.on).toHaveBeenCalledWith(CLOSE_REQUEST_CHANNEL, listener);
    unsubscribe();
    expect(electron.removeListener).toHaveBeenCalledWith(
      CLOSE_REQUEST_CHANNEL,
      listener,
    );
  });

  it('confirms a close through the confirm channel', () => {
    exposedApi.confirmClose();

    expect(electron.send).toHaveBeenCalledWith(CONFIRM_CLOSE_CHANNEL);
  });
});
