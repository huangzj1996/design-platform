import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  type OpenDialogOptions,
} from 'electron';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createDiagnostic } from '@design-ai/design-schema';
import started from 'electron-squirrel-startup';
import {
  createDesignFile,
  resolveProjectDirectory,
} from './create-design-file';
import { readDesignFile } from './read-design-file';
import { fileIdentity } from './design-path';
import { exportPageDescription } from './export-page-description';
import { DesignFileSaver } from './save-design-file';
import { ConversationStore } from './conversation-store';
import { saveLayerExport } from './save-layer-export';
import {
  bindMcpEditor,
  closeAgents,
  documentDeleted,
  documentRenamed,
  startDesktopMcp,
} from './mcp/service';
import { SessionStore } from './session-store';
import { EDITOR_SYNC } from '../electron-preload/editor';
import {
  IMAGE_FILE_EXTENSIONS,
  copyImageAsset,
  loadImageAssets,
} from './image-assets';
import { renameDesignFile, trashDesignFile } from './manage-design-file';
import { loadShaderAssets } from './shader-assets';
import {
  CHOOSE_IMAGE_ASSET_CHANNEL,
  CLOSE_REQUEST_CHANNEL,
  CONFIRM_CLOSE_CHANNEL,
  CREATE_DESIGN_FILE_CHANNEL,
  DELETE_DESIGN_FILE_CHANNEL,
  DesktopDiagnosticCodes,
  EXPORT_PAGE_DESCRIPTION_CHANNEL,
  LOAD_IMAGE_ASSETS_CHANNEL,
  LOAD_SESSION_CHANNEL,
  LOAD_SHADER_ASSETS_CHANNEL,
  OPEN_DESIGN_FILE_CHANNEL,
  OPEN_DESIGN_FILE_PATH_CHANNEL,
  RENAME_DESIGN_FILE_CHANNEL,
  SAVE_DESIGN_FILE_CHANNEL,
  SAVE_LAYER_EXPORT_CHANNEL,
  SAVE_SESSION_CHANNEL,
  type ChooseImageAssetResult,
  type CreateDesignFileResult,
  type DeleteDesignFileResult,
  type LoadImageAssetsResult,
  type LoadShaderAssetsResult,
  type OpenDesignFileResult,
  type SaveDesignFileInput,
  type SaveDesignFileResult,
} from '../electron-preload/contract';

const confirmedCloseWindows = new WeakSet<BrowserWindow>();
const TRASH_CONFIRMATION_RESPONSE = 1;

interface AssetLoadRequest {
  readonly filePath: string | null;
  readonly urls: readonly string[];
}

/** Validates the `{ filePath, urls }` request shared by the asset loaders. */
function assetLoadRequest(input: unknown): AssetLoadRequest | null {
  if (input === null || typeof input !== 'object') {
    return null;
  }
  const { filePath, urls } = input as Partial<AssetLoadRequest>;
  if (typeof filePath !== 'string' && filePath !== null) {
    return null;
  }
  if (!Array.isArray(urls) || !urls.every((url) => typeof url === 'string')) {
    return null;
  }
  return { filePath, urls };
}

const createWindow = (conversations: ConversationStore) => {
  const mainWindow = new BrowserWindow({
    show: false,
    backgroundColor: '#f6f6f6',
    width: 1280,
    height: 800,
    minWidth: 500,
    minHeight: 350,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  bindMcpEditor(mainWindow.webContents, conversations);
  // Chromium can paint the loading screen before React restores the workspace.
  const workspaceReady = once(mainWindow.webContents.ipc, EDITOR_SYNC);
  mainWindow.once('ready-to-show', async () => {
    // Keep a failed renderer or slow file restore visible for diagnosis.
    await Promise.race([
      workspaceReady,
      delay(5000, undefined, { ref: false }),
    ]);
    if (!mainWindow.isDestroyed()) mainWindow.show();
  });

  // The renderer flushes pending saves before the window is allowed to close.
  // A failed save keeps the window open and shows the retry entry.
  mainWindow.on('close', (event) => {
    if (confirmedCloseWindows.has(mainWindow)) {
      return;
    }
    event.preventDefault();
    mainWindow.webContents.send(CLOSE_REQUEST_CHANNEL);
  });

  // and load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
    if (process.env.DESIGN_AI_OPEN_DEVTOOLS === '1') {
      mainWindow.webContents.openDevTools();
    }
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }
};

const registerDesignFileHandlers = (
  projectDirectory: string,
  conversations: ConversationStore,
) => {
  const saver = new DesignFileSaver({ projectDirectory, conversations });
  startDesktopMcp(projectDirectory, saver);

  /** The validated snapshot read from disk becomes the saved baseline. */
  const rememberOpened = (
    result: OpenDesignFileResult,
  ): OpenDesignFileResult => {
    if (result.status === 'opened') {
      saver.rememberSaved(result.filePath, result.document);
    }
    return result;
  };

  ipcMain.handle(
    OPEN_DESIGN_FILE_CHANNEL,
    async (event): Promise<OpenDesignFileResult> => {
      const options: OpenDialogOptions = {
        title: '打开或导入设计稿',
        properties: ['openFile'],
        filters: [
          { name: '设计稿', extensions: ['json', 'pen'] },
          { name: 'Pencil 设计稿', extensions: ['pen'] },
          { name: '原生设计稿', extensions: ['json'] },
        ],
      };
      const browserWindow = BrowserWindow.fromWebContents(event.sender);
      const selection = browserWindow
        ? await dialog.showOpenDialog(browserWindow, options)
        : await dialog.showOpenDialog(options);

      if (selection.canceled || selection.filePaths.length === 0) {
        return { status: 'cancelled' };
      }

      return rememberOpened(await readDesignFile(selection.filePaths[0]));
    },
  );

  ipcMain.handle(
    OPEN_DESIGN_FILE_PATH_CHANNEL,
    async (_event, filePath: unknown): Promise<OpenDesignFileResult> => {
      if (typeof filePath !== 'string' || filePath.trim() === '') {
        return {
          status: 'failed',
          filePath: typeof filePath === 'string' ? filePath : '',
          errors: [
            createDiagnostic(
              DesktopDiagnosticCodes.openFailed,
              '$',
              '无效的设计稿路径',
            ),
          ],
        };
      }

      return rememberOpened(await readDesignFile(filePath));
    },
  );

  ipcMain.handle(
    CREATE_DESIGN_FILE_CHANNEL,
    async (): Promise<CreateDesignFileResult> => {
      const result = await createDesignFile(projectDirectory);
      if (result.status === 'created') {
        saver.rememberSaved(result.filePath, result.document);
        result.linkIdentity = fileIdentity(result.filePath);
      }
      return result;
    },
  );

  ipcMain.handle(
    SAVE_DESIGN_FILE_CHANNEL,
    async (
      _event,
      input: SaveDesignFileInput,
    ): Promise<SaveDesignFileResult> => {
      if (
        input === null ||
        typeof input !== 'object' ||
        (input.filePath !== null && typeof input.filePath !== 'string')
      ) {
        return {
          status: 'failed',
          filePath: null,
          errors: [
            createDiagnostic(
              DesktopDiagnosticCodes.fileWriteError,
              '$',
              '无效的保存请求',
            ),
          ],
        };
      }
      const result = await saver.save(input);
      if (result.status === 'saved')
        result.linkIdentity = fileIdentity(result.filePath);
      return result;
    },
  );

  ipcMain.on(CONFIRM_CLOSE_CHANNEL, async (event) => {
    const browserWindow = BrowserWindow.fromWebContents(event.sender);
    if (browserWindow === null) {
      return;
    }
    await closeAgents(event.sender);
    if (event.sender.isDestroyed()) return;
    confirmedCloseWindows.add(browserWindow);
    browserWindow.close();
  });

  ipcMain.handle(EXPORT_PAGE_DESCRIPTION_CHANNEL, (_event, input: unknown) =>
    exportPageDescription(input, projectDirectory),
  );

  ipcMain.handle(SAVE_LAYER_EXPORT_CHANNEL, (event, input: unknown) =>
    saveLayerExport(input, projectDirectory, async (options) => {
      const browserWindow = BrowserWindow.fromWebContents(event.sender);
      return browserWindow === null
        ? { canceled: true, filePath: '' }
        : dialog.showSaveDialog(browserWindow, options);
    }),
  );

  ipcMain.handle(RENAME_DESIGN_FILE_CHANNEL, async (_event, input: unknown) => {
    const result = await renameDesignFile(input);
    if (result.status === 'renamed') {
      saver.renamed(result.previousPath, result.filePath);
      await documentRenamed(result.previousPath, result.filePath);
    }
    return result;
  });

  ipcMain.handle(
    CHOOSE_IMAGE_ASSET_CHANNEL,
    async (event, input: unknown): Promise<ChooseImageAssetResult> => {
      const filePath =
        typeof input === 'object' && input !== null
          ? (input as { filePath?: unknown }).filePath
          : undefined;
      if (filePath !== null && typeof filePath !== 'string') {
        return {
          status: 'failed',
          errors: [
            createDiagnostic(
              DesktopDiagnosticCodes.imageCopyError,
              '$',
              '无效的图片选择请求',
            ),
          ],
        };
      }

      const options: OpenDialogOptions = {
        title: '选择图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: [...IMAGE_FILE_EXTENSIONS] }],
      };
      const browserWindow = BrowserWindow.fromWebContents(event.sender);
      const selection = browserWindow
        ? await dialog.showOpenDialog(browserWindow, options)
        : await dialog.showOpenDialog(options);
      if (selection.canceled || selection.filePaths.length === 0) {
        return { status: 'cancelled' };
      }

      return copyImageAsset(selection.filePaths[0], filePath, projectDirectory);
    },
  );

  ipcMain.handle(
    LOAD_IMAGE_ASSETS_CHANNEL,
    async (_event, input: unknown): Promise<LoadImageAssetsResult> => {
      const request = assetLoadRequest(input);
      return request === null
        ? { assets: [] }
        : loadImageAssets(request, projectDirectory);
    },
  );

  ipcMain.handle(
    LOAD_SHADER_ASSETS_CHANNEL,
    async (_event, input: unknown): Promise<LoadShaderAssetsResult> => {
      const request = assetLoadRequest(input);
      return request === null
        ? { assets: [] }
        : loadShaderAssets(request, projectDirectory);
    },
  );

  ipcMain.handle(
    DELETE_DESIGN_FILE_CHANNEL,
    async (event, filePath: unknown): Promise<DeleteDesignFileResult> => {
      if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
        return {
          status: 'failed',
          filePath: '',
          errors: [
            createDiagnostic(
              DesktopDiagnosticCodes.fileWriteError,
              '$',
              '无效的设计稿路径',
            ),
          ],
        };
      }
      const browserWindow = BrowserWindow.fromWebContents(event.sender);
      let documentId: string | undefined;
      const result = await trashDesignFile(
        filePath,
        (target) => {
          documentId = conversations.identify(target);
          return shell.trashItem(target);
        },
        async (target) => {
          const options = {
            type: 'warning' as const,
            title: '删除设计稿',
            message: `将“${path.basename(target)}”移到回收站？`,
            detail:
              '设计稿将移到系统回收站。此稿的对话记录和草稿将永久删除，恢复文件也无法找回。',
            buttons: ['取消', '移到回收站'],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          };
          const confirmation = browserWindow
            ? await dialog.showMessageBox(browserWindow, options)
            : await dialog.showMessageBox(options);
          return confirmation.response === TRASH_CONFIRMATION_RESPONSE;
        },
      );
      if (result.status === 'deleted' || result.status === 'missing') {
        // Drop stale path mappings in both cases. Only trashing the original
        // file authorizes deleting its local conversations.
        saver.deleted(
          result.filePath,
          result.status === 'deleted' ? documentId : undefined,
        );
        await documentDeleted(result.filePath);
      }
      return result;
    },
  );
};

const registerSessionHandlers = (sessionFilePath: string) => {
  const store = new SessionStore({ filePath: sessionFilePath });

  ipcMain.handle(LOAD_SESSION_CHANNEL, () => store.load());
  ipcMain.handle(SAVE_SESSION_CHANNEL, (_event, session: unknown) => {
    return store.save(session);
  });
};

// Only the primary instance owns the editor and local service.
if (started || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const conversations = new ConversationStore(
    path.join(app.getPath('userData'), 'conversations.sqlite'),
  );
  app.once('will-quit', () => conversations.close());
  app.on('second-instance', () => {
    const current = BrowserWindow.getAllWindows()[0];
    if (!current) {
      if (app.isReady()) createWindow(conversations);
      return;
    }
    if (current.isMinimized()) current.restore();
    if (current.isVisible()) current.focus();
  });

  // This method will be called when Electron has finished
  // initialization and is ready to create browser windows.
  // Some APIs can only be used after this event occurs.
  app.whenReady().then(() => {
    const projectDirectory = resolveProjectDirectory(
      process.env.DESIGN_AI_PROJECT_DIR,
      app.getPath('documents'),
    );
    registerDesignFileHandlers(projectDirectory, conversations);
    registerSessionHandlers(
      path.join(app.getPath('userData'), 'design-session.json'),
    );
    createWindow(conversations);

    // On OS X it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow(conversations);
      }
    });
  });

  // Quit when all windows are closed, except on macOS. There, it's common
  // for applications and their menu bar to stay active until the user quits
  // explicitly with Cmd + Q.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
