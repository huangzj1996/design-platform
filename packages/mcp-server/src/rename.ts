import { link, lstat, rename, unlink } from 'node:fs/promises';

export interface RenameDependencies {
  link?: typeof link;
  unlink?: typeof unlink;
  rename?: typeof rename;
}

/** The caller validates both paths. Never replace an existing destination. */
export async function renameExclusively(
  previousPath: string,
  filePath: string,
  dependencies: RenameDependencies = {},
) {
  if (previousPath === filePath) return;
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
    return;
  }
  // Creating the new name is exclusive even if another process races us.
  await (dependencies.link ?? link)(previousPath, filePath);
  try {
    await (dependencies.unlink ?? unlink)(previousPath);
  } catch (error) {
    await unlink(filePath);
    throw error;
  }
}
