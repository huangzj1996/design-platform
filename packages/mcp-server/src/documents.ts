import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseDesignDocument } from '@design-ai/design-schema';
import { createBlankDocument } from '@design-ai/editor-core';
import type { McpAccess, McpIdentity } from './auth/access';
import type { ReadSession, WithRename } from './contracts/editor';
import { WriteResultUnknown } from './contracts/write-result';
import { renameExclusively } from './rename';

export function isNativeDesignPath(filePath: string) {
  return /\.json$/i.test(filePath) && !/\.page\.json$/i.test(filePath);
}

function designFileName(name: string) {
  const base = name.replace(/\.json$/i, '');
  const file = base === name ? name + '.json' : name;
  if (
    !base ||
    base !== base.trim() ||
    base.endsWith('.') ||
    /[<>:"/\\|?*\p{Cc}]/u.test(base) ||
    /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(base) ||
    !isNativeDesignPath(file)
  ) {
    throw new Error('无效的设计稿名称');
  }
  return file;
}

export class McpDocuments {
  private readonly ids = new Map<string, string>();
  private readonly paths = new Map<string, string>();

  constructor(
    private readonly access: McpAccess,
    private readonly openDocumentPaths: () => readonly string[] = () => [],
    private readonly readSession?: ReadSession,
    private readonly withRename: WithRename = (_, __, commit) => commit(),
  ) {}

  /** An ID identifies a file for this run only. It never grants access. */
  resolve(identity: McpIdentity, documentId: string) {
    const filePath = this.paths.get(documentId);
    return filePath ? this.register(identity, filePath) : undefined;
  }

  async read(identity: McpIdentity, documentId: string) {
    const authorize = (expected?: string) => {
      const target = this.resolve(identity, documentId);
      if (!target || (expected && target.filePath !== expected))
        throw new Error('设计稿不存在或无权读取');
      return target;
    };
    const { filePath } = authorize();
    let snapshot = await this.readSession?.(filePath);
    let fromEditor = true;
    if (!snapshot) {
      authorize(filePath);
      const raw = await readFile(filePath, 'utf8').catch(() => '');
      // The editor might have loaded the tab while I/O was pending.
      snapshot = await this.readSession?.(filePath);
      if (!snapshot) {
        fromEditor = false;
        const parsed = parseDesignDocument(raw);
        if (!parsed.ok) throw new Error('无法读取设计稿');
        snapshot = {
          document: parsed.document,
          revision: 0,
          selection: [],
          isActive: false,
          task: { status: 'idle' },
        };
      }
    }
    const isOpen =
      fromEditor ||
      this.openDocumentPaths().some((p) => path.relative(p, filePath) === '');
    return {
      ...snapshot,
      ...authorize(filePath),
      isOpen,
      document: { ...snapshot.document, filePath },
    };
  }

  /** Register an already validated native design, rechecking the current target. */
  register(identity: McpIdentity, filePath: string) {
    if (!isNativeDesignPath(filePath)) return;
    try {
      if (path.relative(filePath, realpathSync.native(filePath)) !== '') return;
    } catch {
      return;
    }
    const grant = this.access.directoryFor(identity, filePath);
    if (!grant) return;
    const documentId = this.ids.get(filePath) ?? randomUUID();
    this.ids.set(filePath, documentId);
    this.paths.set(documentId, filePath);
    return {
      filePath,
      documentId,
      name: path.parse(filePath).name,
      directoryId: grant.id,
      relativePath: path
        .relative(grant.path, filePath)
        .split(path.sep)
        .join('/'),
      permission: grant.permission,
    };
  }

  async create(identity: McpIdentity, directoryId: string, name: string) {
    const grant = this.access
      .directories(identity)
      .find((d) => d.id === directoryId);
    if (
      !grant ||
      grant.permission !== 'read-write' ||
      this.access.directoryFor(identity, grant.path)?.id !== directoryId
    ) {
      throw new Error('目录未授权写入');
    }
    const filePath = path.join(grant.path, designFileName(name));
    const document = { ...createBlankDocument(), filePath };
    try {
      await writeFile(filePath, `${JSON.stringify(document, null, 2)}\n`, {
        flag: 'wx',
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new Error('已存在同名文件', { cause: error });
      throw new Error('无法创建设计稿', { cause: error });
    }
    const target = this.register(identity, filePath);
    if (!target) throw new Error('无法访问新设计稿');
    return {
      documentId: target.documentId,
      name: target.name,
      relativePath: target.relativePath,
    };
  }

  deleted(filePath: string) {
    for (const [registered, documentId] of this.ids) {
      if (path.relative(registered, filePath) !== '') continue;
      this.ids.delete(registered);
      this.paths.delete(documentId);
    }
  }

  renamed(previousPath: string, filePath: string) {
    const documentId = this.ids.get(previousPath);
    if (!documentId) return;
    this.ids.delete(previousPath);
    const stale = this.ids.get(filePath);
    if (stale) this.paths.delete(stale);
    this.ids.set(filePath, documentId);
    this.paths.set(documentId, filePath);
  }

  async rename(identity: McpIdentity, documentId: string, newName: string) {
    const target = this.resolve(identity, documentId);
    if (target?.permission !== 'read-write')
      throw new Error('设计稿不存在或无权写入');
    const previousPath = target.filePath;
    const filePath = path.join(
      path.dirname(previousPath),
      designFileName(newName),
    );
    const authorize = () => {
      const current = this.resolve(identity, documentId);
      if (
        current?.permission !== 'read-write' ||
        current.filePath !== previousPath ||
        this.access.directoryFor(identity, path.dirname(filePath))?.id !==
          current.directoryId
      )
        throw new Error('设计稿不存在或无权写入');
    };
    try {
      await this.withRename(previousPath, filePath, async () => {
        authorize();
        const raw = await readFile(previousPath, 'utf8');
        if (!parseDesignDocument(raw).ok) throw new Error('无效的设计稿');
        authorize();
        await renameExclusively(previousPath, filePath);
        this.renamed(previousPath, filePath);
      });
    } catch (error) {
      if (error instanceof WriteResultUnknown) throw error;
      throw new Error('无法重命名设计稿', { cause: error });
    }
    return {
      documentId,
      name: path.parse(filePath).name,
      relativePath: path.posix.join(
        path.posix.dirname(target.relativePath),
        path.basename(filePath),
      ),
    };
  }

  async search(
    identity: McpIdentity,
    query: string | undefined,
    match: 'exact' | 'fuzzy',
  ) {
    const files: string[] = [];
    const walk = async (folder: string, directoryId: string) => {
      if (this.access.directoryFor(identity, folder)?.id !== directoryId)
        return;
      const entries = await readdir(folder, { withFileTypes: true }).catch(
        () => [],
      );
      for (const entry of entries) {
        const filePath = path.join(folder, entry.name);
        if (entry.isDirectory()) await walk(filePath, directoryId);
        else if (entry.isFile() && isNativeDesignPath(filePath)) {
          const name = path.parse(entry.name).name;
          if (
            query &&
            !(match === 'exact'
              ? name === query
              : name.toLowerCase().includes(query.toLowerCase()))
          )
            continue;
          if (this.access.directoryFor(identity, filePath)?.id !== directoryId)
            continue;
          try {
            if (parseDesignDocument(await readFile(filePath, 'utf8')).ok)
              files.push(filePath);
          } catch {
            // Skip inaccessible or malformed files without disclosing their paths.
          }
        }
      }
    };
    for (const grant of this.access.directories(identity)) {
      await walk(grant.path, grant.id);
    }
    const open = this.openDocumentPaths();
    return files.sort().flatMap((filePath) => {
      const target = this.register(identity, filePath);
      if (!target) return [];
      const { documentId, name, directoryId, relativePath, permission } =
        target;
      return [
        {
          documentId,
          name,
          directoryId,
          relativePath,
          permission,
          isOpen: open.some((p) => path.relative(p, filePath) === ''),
        },
      ];
    });
  }
}
