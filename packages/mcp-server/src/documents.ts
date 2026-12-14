import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseDesignDocument } from '@design-ai/design-schema';
import type { McpAccess, McpIdentity } from './auth/access';

export function isNativeDesignPath(filePath: string) {
  return /\.json$/i.test(filePath) && !/\.page\.json$/i.test(filePath);
}

export class McpDocuments {
  private readonly ids = new Map<string, string>();
  private readonly paths = new Map<string, string>();

  constructor(
    private readonly access: McpAccess,
    private readonly openDocumentPaths: () => readonly string[] = () => [],
  ) {}

  /** An ID identifies a file for this run only. It never grants access. */
  resolve(identity: McpIdentity, documentId: string) {
    const filePath = this.paths.get(documentId);
    return filePath ? this.register(identity, filePath) : undefined;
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
