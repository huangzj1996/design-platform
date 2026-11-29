import { link, lstat, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createDiagnostic } from '@design-ai/design-schema';
import type {
  DeleteDesignFileResult,
  RenameDesignFileResult,
} from '../electron-preload/contract';
import { errorMessage } from './error-message';

interface RenameDependencies {
  link?: typeof link;
  unlink?: typeof unlink;
  rename?: typeof rename;
}

function failure(filePath: unknown, operation: string, error: unknown) {
  return {
    status: 'failed' as const,
    filePath: typeof filePath === 'string' ? filePath : '',
    errors: [
      createDiagnostic(
        'file_write_error',
        '$',
        `${operation}失败：${errorMessage(error)}`,
      ),
    ],
  };
}

/** Restricts file actions to regular design files, never a directory or link. */
async function validateDesignFile(filePath: unknown): Promise<string> {
  if (
    typeof filePath !== 'string' ||
    !path.isAbsolute(filePath) ||
    !['.json', '.pen'].includes(path.extname(filePath).toLowerCase())
  ) {
    throw new Error('无效的设计稿路径');
  }
  const stats = await lstat(filePath);
  if (!stats.isFile()) {
    throw new Error('只能操作设计稿文件');
  }
  return filePath;
}

function renameTarget(filePath: string, newName: unknown): string {
  if (typeof newName !== 'string') {
    throw new Error('请输入文件名');
  }
  let name = newName.trim();
  if (
    name === '' ||
    name === '.' ||
    name === '..' ||
    /[\\/<>:"|?*]/.test(name) ||
    [...name].some((character) => character.charCodeAt(0) < 32) ||
    name.endsWith('.') ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  ) {
    throw new Error('文件名不能包含路径、保留名称或无效字符');
  }
  const extension = path.extname(filePath);
  if (path.extname(name) === '') {
    name += extension;
  }
  if (path.extname(name).toLowerCase() !== extension.toLowerCase()) {
    throw new Error(`请保留 ${extension} 文件扩展名`);
  }
  return path.join(path.dirname(filePath), name);
}

/** Renames within the original directory without overwriting another file. */
export async function renameDesignFile(
  input: unknown,
  dependencies: RenameDependencies = {},
): Promise<RenameDesignFileResult> {
  const request = input as { filePath?: unknown; newName?: unknown } | null;
  const originalPath = request?.filePath;
  try {
    const previousPath = await validateDesignFile(originalPath);
    const filePath = renameTarget(previousPath, request?.newName);
    if (previousPath === filePath) {
      return { status: 'renamed', previousPath, filePath };
    }

    if (
      process.platform === 'win32' &&
      previousPath.toLowerCase() === filePath.toLowerCase()
    ) {
      const [source, target] = await Promise.all([
        lstat(previousPath),
        lstat(filePath),
      ]);
      if (source.ino !== target.ino || source.dev !== target.dev) {
        throw new Error('同名文件已存在');
      }
      await (dependencies.rename ?? rename)(previousPath, filePath);
    } else {
      // Creating the new name is exclusive, including when another process
      // creates that name during the operation. The original survives errors.
      await (dependencies.link ?? link)(previousPath, filePath);
      try {
        await (dependencies.unlink ?? unlink)(previousPath);
      } catch (error) {
        await unlink(filePath);
        throw error;
      }
    }
    return { status: 'renamed', previousPath, filePath };
  } catch (error) {
    return failure(originalPath, '重命名设计稿', error);
  }
}

/** The caller supplies the platform trash API; no permanent deletion occurs. */
export async function trashDesignFile(
  filePath: unknown,
  trashItem: (filePath: string) => Promise<void>,
): Promise<DeleteDesignFileResult> {
  try {
    const validated = await validateDesignFile(filePath);
    await trashItem(validated);
    return { status: 'deleted', filePath: validated };
  } catch (error) {
    return failure(filePath, '删除设计稿', error);
  }
}
