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
export function resolveLocalAssetPath(
  url: string,
  baseDirectory: string,
): LocalAssetPath {
  const resolved = path.isAbsolute(url)
    ? path.normalize(url)
    : path.resolve(baseDirectory, url);
  const relative = path.relative(baseDirectory, resolved);
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return { error: '本地资源必须位于设计稿所在目录内' };
  }
  return { path: resolved };
}
