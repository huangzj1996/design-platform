import { lstat } from 'node:fs/promises';
import {
  renameExclusively,
  type RenameDependencies,
} from '@design-ai/mcp-server';
import path from 'node:path';
import { createDiagnostic } from '@design-ai/design-schema';
import type {
  DeleteDesignFileResult,
  RenameDesignFileResult,
} from '../electron-preload/contract';
import { errorMessage } from './error-message';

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

function validateDesignPath(filePath: unknown): string {
  if (
    typeof filePath !== 'string' ||
    !path.isAbsolute(filePath) ||
    !['.json', '.pen'].includes(path.extname(filePath).toLowerCase())
  ) {
    throw new Error('无效的设计稿路径');
  }
  return filePath;
}

/** Restricts file actions to regular design files, never a directory or link. */
async function designFileStats(filePath: string) {
  const stats = await lstat(filePath);
  if (!stats.isFile()) {
    throw new Error('只能操作设计稿文件');
  }
  return stats;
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
    const previousPath = validateDesignPath(originalPath);
    await designFileStats(previousPath);
    const filePath = renameTarget(previousPath, request?.newName);
    await renameExclusively(previousPath, filePath, dependencies);
    return { status: 'renamed', previousPath, filePath };
  } catch (error) {
    return failure(originalPath, '重命名设计稿', error);
  }
}

/**
 * Validates the target before asking for confirmation, then hands the still
 * untouched file to the platform trash. The caller supplies both UI and trash
 * APIs so no permanent deletion or save happens here.
 */
export async function trashDesignFile(
  filePath: unknown,
  trashItem: (filePath: string) => Promise<void>,
  confirm: (filePath: string) => Promise<boolean>,
): Promise<DeleteDesignFileResult> {
  try {
    const validated = validateDesignPath(filePath);
    // Only an initially missing file can be removed without confirmation.
    const beforeConfirmation = await designFileStats(validated).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      },
    );
    if (!beforeConfirmation) {
      return { status: 'missing', filePath: validated };
    }
    if (!(await confirm(validated))) {
      return { status: 'cancelled' };
    }
    const afterConfirmation = await designFileStats(validated);
    if (
      beforeConfirmation.dev !== afterConfirmation.dev ||
      beforeConfirmation.ino !== afterConfirmation.ino ||
      beforeConfirmation.size !== afterConfirmation.size ||
      beforeConfirmation.mtimeMs !== afterConfirmation.mtimeMs
    ) {
      throw new Error('文件在确认期间已发生变化，请重新确认');
    }
    await trashItem(validated);
    return { status: 'deleted', filePath: validated };
  } catch (error) {
    return failure(filePath, '删除设计稿', error);
  }
}
