import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  RENAME_REQUEST,
  type EditorWorkspace,
  type RenameRequest,
} from '../../electron-preload/editor';

type Sender = Pick<Electron.WebContents, 'send'>;

interface PendingRename {
  sender: Sender;
  request: RenameRequest;
  commit?: () => Promise<void>;
  committed: boolean;
  finish: (applied: boolean) => void;
}

/** Only main knows the authorized operation. The editor decides when its
 * save queue is ready, then acknowledges the updated session and recent list. */
export class EditorRenames {
  private pending = new Map<string, PendingRename>();

  sync(workspace?: EditorWorkspace) {
    for (const {
      request: { payload },
      commit,
      finish,
    } of this.pending.values()) {
      if (!workspace || payload.windowId !== workspace.windowId) {
        finish(false);
      } else if (commit) {
        const tab = workspace.tabs.find(
          (item) => item.filePath === payload.previousPath,
        );
        if (
          (tab?.documentId ?? null) !== payload.documentId ||
          (tab?.sessionId ?? null) !== payload.sessionId
        )
          finish(false);
      }
    }
  }

  request(
    sender: Sender,
    workspace: EditorWorkspace,
    previousPath: string,
    filePath: string,
    commit: () => Promise<void>,
  ) {
    const tab = workspace.tabs.find(
      (item) => path.relative(item.filePath, previousPath) === '',
    );
    const requestId = randomUUID();
    const request: RenameRequest = {
      requestId,
      command: 'rename-document',
      payload: {
        windowId: workspace.windowId,
        previousPath: tab?.filePath ?? previousPath,
        filePath,
        documentId: tab?.documentId ?? null,
        sessionId: tab?.sessionId ?? null,
      },
    };
    return new Promise<void>((resolve, reject) => {
      const finish = (applied: boolean) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (applied) resolve();
        else reject(new Error('无法确认编辑器改名结果'));
      };
      const timer = setTimeout(() => finish(false), 15_000);
      this.pending.set(requestId, {
        request,
        sender,
        commit,
        committed: false,
        finish,
      });
      try {
        sender.send(RENAME_REQUEST, request);
      } catch {
        finish(false);
      }
    });
  }

  async commit(sender: Sender, requestId: string) {
    const entry = this.pending.get(requestId);
    if (!entry?.commit || sender !== entry.sender) return false;
    const { commit } = entry;
    entry.commit = undefined;
    try {
      await commit();
      entry.committed = true;
      return true;
    } catch {
      return false;
    }
  }

  receive(sender: Sender, requestId: string, applied: boolean) {
    const entry = this.pending.get(requestId);
    if (entry && entry.sender === sender)
      entry.finish(applied === true && entry.committed);
  }
}
