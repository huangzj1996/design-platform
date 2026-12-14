import { realpath } from 'node:fs/promises';
import path from 'node:path';

/** Directory that owns a design's sibling asset folders. */
export function designDirectory(
  filePath: string | null,
  projectDirectory: string,
): string {
  return filePath === null
    ? path.resolve(projectDirectory)
    : path.dirname(filePath);
}

/** Result of resolving a local asset reference inside its design directory. */
export type LocalAssetPath =
  | { readonly path: string }
  | { readonly error: string };

/**
 * Resolves a relative or absolute local reference inside `baseDirectory`.
 * References that leave the design directory are rejected, while a child
 * whose name merely starts with two dots stays valid.
 */
export async function resolveLocalAssetPath(
  url: string,
  baseDirectory: string,
): Promise<LocalAssetPath> {
  const resolved = path.isAbsolute(url)
    ? path.normalize(url)
    : path.resolve(baseDirectory, url);
  const error = '本地资源必须位于设计稿所在目录内';
  if (!within(baseDirectory, resolved)) return { error };
  // Junctions and symlinks can escape even when the stored URL is relative.
  const [directory, target] = await Promise.all([
    realpath(baseDirectory),
    realpath(resolved),
  ]);
  return within(directory, target) ? { path: target } : { error };
}

function within(directory: string, target: string) {
  const relative = path.relative(directory, target);
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}
