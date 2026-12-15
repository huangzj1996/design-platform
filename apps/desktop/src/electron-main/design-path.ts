import { lstatSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

export function linkIdentityOf(filePath: string) {
  const info = lstatSync(filePath, { bigint: true, throwIfNoEntry: false });
  if (info && info.nlink > 1n && info.ino && info.isFile())
    return `${info.dev}:${info.ino}:${info.birthtimeNs}`;
}

/** Match MCP's real directory without following a link at the file itself. */
export async function resolveDesignPath(filePath: string): Promise<string> {
  if (!/\.json$/i.test(filePath)) return filePath;
  const normalized = path.join(
    await realpath(path.dirname(filePath)),
    path.basename(filePath),
  );
  if (process.platform !== 'win32') return normalized;
  const file = await lstat(normalized).catch(() => undefined);
  if (!file?.isFile()) return normalized;
  return path.join(
    path.dirname(normalized),
    path.basename(await realpath(normalized)),
  );
}
